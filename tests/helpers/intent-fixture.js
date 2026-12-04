// Existing catalogue/stream tests supply the reply model only. Mock the new
// classification stage separately so its JSON never masquerades as a reply.
export async function fixtureIntent(input){
 const {parseMusicRequest,parseCurationRequest}=await import('../../server/music-intent.js');
 const direct=parseMusicRequest(input),curation=parseCurationRequest(input);
 const artists=['测试歌手','周杰伦','王菲','周深','陈奕迅','草东没有派对'].filter(a=>input.includes(a));
 const blocked=/(?:别|不要|不想|不需要).{0,6}(?:换歌|音乐|放歌|推荐|播放)|睡觉不应该|先聊聊|歌名有点糊|什么意思|不要点歌|不要播放|不要切到下一首|不需要音乐|不要下一首|不用播歌|别放歌|不加队列|不往待播/.test(input);
 const wants=!blocked&&(direct||curation||/(?:放|播|来一|挑|安排|承包|tracks by|整上|整点|整几|下一首|留到|接到|串起来|接下来|接着|作品|来点|垫底|选首|换一首|该放|应该放|别的轻一点)/i.test(input));
 const tracks=direct?.title?[direct.title]:direct?.query&&!artists.length?[direct.query]:[];
 let intent=wants?(artists.length||tracks.length?'SEARCH':'RECOMMEND'):artists.length||/不喜欢说唱|听不惯|喜欢钢琴/.test(input)?'MUSIC_CHAT':'CHAT';
 // These intentionally non-template utterances belong to semantic classifier fixtures.
 if(/之前提过|那个版本|只要.*版本/.test(input))intent='SEARCH';
 if(/原版十年/.test(input))return {intent:'SEARCH',confidence:.95,explicit_play:true,entities:{artists:['陈奕迅'],tracks:['十年'],playlist_keywords:[],mood:'',scene:'',sentiment:'neutral'}};
 return {intent,confidence:.95,explicit_play:Boolean(wants),entities:{artists,tracks,playlist_keywords:[],mood:'',scene:'',sentiment:/不喜欢|听不惯/.test(input)?'negative':'neutral'}};
}
// Migration adapter for historical *test data*, never imported by application code.
// A legacy fixture is a scripted model recipe, not a runtime intent classifier.
// Real native HTTP/SSE protocol is independently exercised by react-http.test.js.
export function mockIntentFetch(t,handler,classifier=fixtureIntent){
 const conversations=new Map(),requests=[];
 const response=message=>Response.json({choices:[{message:{role:'assistant',...message}}]});
 const calls=items=>response({content:null,tool_calls:items.map(([name,args],i)=>({id:'fixture_'+requests.length+'_'+i,type:'function',function:{name,arguments:JSON.stringify(args)}}))});
 const text=(say,requires=[])=>response({content:JSON.stringify({requires,say})});
 const mock=t.mock.method(globalThis,'fetch',async(url,options)=>{
  if(!String(url).includes('chat/completions')||!options?.body)return handler(url,options);
  const body=JSON.parse(options.body);
  if(body.messages?.[0]?.content.includes('你是意图分类器')){
   const {input}=JSON.parse(body.messages[1].content);return response({content:JSON.stringify(await classifier(input))});
  }
  if(!body.tools){
   if(body.messages?.[0]?.content.includes('requiresAction'))return response({content:'{"requiresAction":false}'});
   return handler(url,options);
  }
  requests.push(body);
  const key=body.messages[1].content;
  let scenario=conversations.get(key);
  if(!scenario){
   const context=JSON.parse(key.split('\n当前sessionFocus:')[0]),input=context.userInput||'';
   const raw=await handler(url,options);let seed={};
   if(!raw.headers.get('content-type')?.startsWith('audio/'))try{const {readToolStream}=await import('../../server/llm-stream.js');const m=await readToolStream(raw);try{seed=JSON.parse(m.content||'{}');}catch{throw new SyntaxError('fixture model returned invalid JSON');}}catch(error){if(error instanceof SyntaxError)throw error;}
   // Native fixture messages are passed through, not reinterpreted.
   if(seed.requires)return response({content:JSON.stringify(seed)});
   const intent=await classifier(input),{parseCurationRequest,parseMusicRequest}=await import('../../server/music-intent.js');
   const parsed=parseCurationRequest(input)||parseMusicRequest(input)||{};
   const r=seed.music_request||{},candidate=seed.play?.[0]||{},automatic=body.messages[0].content.includes('本次为队列见底自动续播');
   const musical=automatic||['SEARCH','RECOMMEND'].includes(intent.intent);
   const artist=r.artist||parsed.artist||intent.entities?.artists?.[0]||'';
   const title=r.title||parsed.title||intent.entities?.tracks?.[0]||'';
   const query=r.queries?.[0]||r.query||[title,artist].filter(Boolean).join(' ')||parsed.queries?.[0]||candidate.query||r.scene||'适合此刻的音乐';
   const extras=seed.nativeTools||[];
   for(const a of seed.actions||[]){
    if(a.type==='like_current')extras.push(['control_player',{action:'like',target:a.payload?.target||'current'}]);
    else if(a.type==='volume')extras.push(['playback_control',{action:'volume',value:a.payload?.value??a.payload?.level??Math.max(0,Math.min(1,(context.prefs?.volume??.8)+(a.payload?.delta||0)))}]);
    else if(a.type==='quiet')extras.push(['control_player',{action:'quiet',enabled:a.payload?.enabled===true}]);
    else if(['pause','resume','next'].includes(a.type)&&!(musical&&a.type==='next'))extras.push(['playback_control',{action:a.type}]);
   }
   scenario={seed,context,intent,r,parsed,artist,title,query,musical,automatic,extras,limit:r.limit||parsed.limit||(title?1:6)};
   conversations.set(key,scenario);
  }
  const q=scenario,results=body.messages.filter(m=>m.role==='tool').map(m=>JSON.parse(m.content));
  if(!results.length){
   const start=[...q.extras];
   if(q.musical&&!q.seed.nativeTools){
    const requiredConstraints={};for(const k of ['exclude_artists','exclude_titles','exclude_genres'])if(q.r[k]?.length)requiredConstraints[k]=q.r[k];
    if(Object.keys(requiredConstraints).length)start.push(['update_session_focus',{mode:'merge',requiredConstraints}]);
    start.push(['netease_search_tracks',{query:q.query,excludeRecent:q.automatic||!q.title,...(q.artist?{artist:q.artist}:{}),limit:10}]);
   }
   if(start.length)return calls(start);
   return text(q.seed.say||'我在，慢慢说。');
  }
  const toolCalls=body.messages.filter(m=>m.role==='assistant').flatMap(m=>m.tool_calls||[]),names=toolCalls.map(c=>c.function.name);
  const searchIndex=names.lastIndexOf('netease_search_tracks'),search=results[searchIndex];
  if(q.musical&&search&& !names.some(n=>['playback_replace_and_play','playback_queue_next'].includes(n))){
   if(!search.ok)return text((q.artist?q.artist+'：':'')+search.error.message);
   let rows=Array.isArray(search.data)?search.data:search.data.tracks||[];
   const oldIds=new Set([q.context.nowPlaying?.id,...(q.context.queue?.queue||[]).map(t=>t.id),...(q.context.memory?.recentPlays||[]).map(t=>t.trackId||t.id)]);
   // The scripted curator chooses new recordings; the runtime still validates provenance.
   rows=rows.filter(t=>!oldIds.has(t.id));
   if(!rows.length)return text('没有找到新的符合条件的可播歌曲，当前播放保持不变。');
   const append=q.automatic||q.r.operation==='enqueue'||q.r.operation==='append'||q.seed.actions?.some(a=>a.type==='enqueue');
   return calls([[append?'playback_queue_next':'playback_replace_and_play',{tracks:rows.slice(0,q.limit).map(({id})=>({id})),...(!append?{reason:'fixture requested playback'}:{}),selection:!q.automatic&&(q.artist||q.title)?'explicit':'automatic'}]]);
  }
  const last=results.at(-1);
  if(!last.ok)return text(last.error.message);
  const requires=names.some(n=>['playback_replace_and_play','playback_queue_next'].includes(n))?['playback']:[];
  const rows=q.musical?[last.data?.nowPlaying,...(last.data?.queue||[])].filter(Boolean):[];
  return text(rows.length?'已安排：'+rows.map(t=>t.title+' — '+t.artist).join('、')+'。':q.seed.say||last.data?.reply||'已完成。',requires);
 });
 mock.nativeRequests=requests;return mock;
}

export async function fixtureFromDecision(input,decision){
 const result=await fixtureIntent(input),r=decision?.music_request;
 if(/(?:先别换歌|不要给我|不要点歌|什么意思|不需要音乐|不往待播|不要切到下一首|不要放歌|也别加队列)/.test(input))return {...result,intent:'CHAT',explicit_play:false};
 if(!r)return result;
 if(r.kind==='none'||r.kind==='clarify'||r.confidence<.75)return {...result,intent:'CHAT',explicit_play:false};
 result.intent=r.kind==='discovery'?'RECOMMEND':'SEARCH';result.explicit_play=true;
 result.entities.artists=r.artist?[r.artist]:[];result.entities.tracks=r.title?[r.title]:[];return result;
}
