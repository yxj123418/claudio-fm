import {mockIntentFetch,fixtureFromDecision} from './helpers/intent-fixture.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'claudio-semantic-intent-'));
process.env.CLAUDIO_DATA_DIR=dir;process.env.CLAUDIO_ENV_PATH=path.join(dir,'.env');process.env.STATE_DB_PATH=path.join(dir,'state.json');
const {config}=await import('../server/config.js');
const {state,StateStore}=await import('../server/state.js');
const {ncmClient}=await import('../server/ncm-service.js');
const {normalizeDecision}=await import('../server/agent-protocol.js');
const {handleChatIntent}=await import('../server/router.js');
const {parseCurationRequest,parseMusicRequest}=await import('../server/music-intent.js');
const song=(id,name,artist='王菲')=>({id,name,ar:[{name:artist}],dt:240000});
const request=(kind,rest={})=>({kind,operation:'replace',confidence:0.95,...rest});
function fixture(t,decision,rows=[song(2001,'红豆'),song(2002,'流年'),song(2003,'传奇')]){
 const calls=[];
 t.mock.method(ncmClient,'request',async(name,params)=>{
  calls.push({name,...params});
  if(['cloudsearch','search'].includes(name))return {result:{songs:typeof rows==='function'?rows(params):rows}};
  if(name==='song_url_v1')return {data:[{url:'https://m1.music.126.net/semantic-fixture.mp3',code:200}]};
  return {};
 });
 mockIntentFetch(t,async(url,options)=>{
  if(options?.method==='POST'){
   const body=JSON.parse(options.body);calls.push({name:'ai',body});
   return new Response(JSON.stringify({choices:[{message:{content:JSON.stringify(typeof decision==='function'?decision(body):decision)}}]}),{headers:{'Content-Type':'application/json'}});
  }
  return new Response('ID3fixture',{headers:{'Content-Type':'audio/mpeg'}});
 },input=>fixtureFromDecision(input,typeof decision==='function'?null:decision));
 return calls;
}
const nativeFetch=globalThis.fetch;
const searches=calls=>calls.filter(c=>['cloudsearch','search'].includes(c.name));
test.beforeEach(()=>{
 state.data=new StateStore(path.join(dir,'fresh')).data;
 Object.assign(config.deepseek,{channel:'custom',apiBase:'http://127.0.0.1:9/v1',apiKey:'isolated-fixture'});
 config.music.provider='netease';config.ncm.cookie='fixture-login-only';config.fish.apiKey='';config.weather.apiKey='';config.feishu.appId='';
 state.updatePrefs({quietRadio:true,volume:0.5});
 state.setNowPlaying({id:'ncm:100',title:'原歌曲',artist:'原歌手',url:'/api/music/stream/ncm/100',source:'ncm'});state.setQueue([]);
});
test('语义请求不能在规范化时因为 chat_only/actions 遗漏被丢弃',()=>{
 const d=normalizeDecision({intent:'chat_only',say:'我来找。',actions:[],music_request:request('artist',{artist:'王菲',limit:4})});
 assert.equal(d.music_request?.kind,'artist');assert.equal(d.music_request?.artist,'王菲');
 assert.deepEqual(d.actions,[],'规范化只保留证据，由统一规划层生成动作');
});
for(const input of ['今夜让王菲承包我的耳朵，挑两首没播过的','王菲安排一下，别总是上回那几首','Would love a couple of tracks by 王菲 tonight'])test('规则未命中仍通过统一语义计划执行：'+input,async t=>{
 assert.equal(parseCurationRequest(input),null);assert.equal(parseMusicRequest(input),null);
 const calls=fixture(t,{intent:'chat_only',say:'我来找。',actions:[],music_request:request('artist',{artist:'王菲',limit:2})});
 const result=await handleChatIntent(input);
 assert.equal(result.musicSearch?.artist,'王菲');assert.equal(result.musicSearch?.found,true);
 assert.ok(searches(calls).length);assert.ok(searches(calls).every(c=>c.keywords==='王菲'));
 assert.equal(result.nowPlaying.artist,'王菲');assert.equal(result.queue.length,1);
 assert.equal(calls.filter(c=>c.name==='ai').length,1,'语义识别复用聊天调用，不能串行增加分类请求');
});
test('裸歌手不能被本地快速路径抢先误当成精确歌名',async t=>{
 const calls=fixture(t,{intent:'direct_play',say:'我来找。',music_request:request('artist',{artist:'周深',limit:2})},[song(2011,'大鱼','周深'),song(2012,'光亮','周深')]);
 const result=await handleChatIntent('给我放一下周深');
 assert.equal(result.nowPlaying.artist,'周深');assert.equal(result.queue.length,1);assert.equal(result.musicSearch?.artist,'周深');
 assert.equal(calls.filter(c=>c.name==='ai').length,1);
});
test('语义精确点歌只有该歌，没有结果不得退化成随机推荐',async t=>{
 const calls=fixture(t,{intent:'chat_only',say:'我来找。',music_request:request('track',{title:'稻香',artist:'周杰伦'})},[]);
 const result=await handleChatIntent('稻香周杰伦那个版本给我整上');
 assert.equal(result.nowPlaying.id,'ncm:100');assert.equal(result.queue.length,0);assert.equal(result.musicSearch?.found,false);
 assert.ok(searches(calls).length);assert.ok(searches(calls).every(c=>c.keywords.includes('稻香')&&c.keywords.includes('周杰伦')));
 assert.ok(calls.every(c=>c.name!=='recommend_songs'));assert.doesNotMatch(result.message.text,/补充歌手/);
});
test('只加待播同时要求不切当前歌，动作由统一计划协调',async t=>{
 const calls=fixture(t,{intent:'chat_only',say:'放到后面。',music_request:request('artist',{artist:'王菲',operation:'enqueue',limit:2})});
 const result=await handleChatIntent('这首先别切，往待播里添两首王菲');
 assert.equal(result.nowPlaying.id,'ncm:100');assert.equal(result.queue.length,2);assert.ok(searches(calls).length);
 assert.equal(result.toolResults.find(a=>a.name==='playback_queue_next')?.name,'playback_queue_next');
});
test('场景语义与排除条件贯穿搜索和候选验证，不仅写进回复',async t=>{
 const calls=fixture(t,{intent:'mood_curate',say:'我来挑。',music_request:request('discovery',{queries:['北欧 氛围音乐'],exclude_artists:['排除歌手'],limit:2})},[song(2021,'不应播放','排除歌手'),song(2022,'森林','合适乐队'),song(2023,'雪线','合适乐队')]);
 const result=await handleChatIntent('耳机里想住进北欧森林，别安排排除歌手');
 assert.equal(result.musicSearch?.found,true);assert.ok(searches(calls).some(c=>c.keywords==='北欧 氛围音乐'));
 assert.ok([result.nowPlaying,...result.queue].every(track=>track.artist==='合适乐队'));assert.equal(result.queue.length,0); // 同一乐队只推荐一首。
});
test('信息不够走澄清且不搜索、不动队列',async t=>{
 const calls=fixture(t,{intent:'direct_play',say:'你指的是哪位歌手的版本？',actions:[{type:'play_now'}],music_request:request('clarify',{question:'你指的是哪位歌手的版本？'})});
 const result=await handleChatIntent('就前面提过但没说名字的那首');
 assert.equal(result.nowPlaying.id,'ncm:100');assert.equal(searches(calls).length,0);assert.equal(result.queue.length,0);
 assert.match(result.message.text,/哪位歌手/);assert.ok(!result.toolResults.some(t=>t.effect==='playback'));
});
test('明确否定覆盖错误模型语义结果，不能补回被禁止的播放动作',async t=>{
 const calls=fixture(t,{intent:'direct_play',say:'来放歌。',actions:[{type:'play_now'}],music_request:request('artist',{artist:'王菲'})});
 const result=await handleChatIntent('不要给我来点王菲的曲子');
 assert.equal(result.nowPlaying.id,'ncm:100');assert.equal(searches(calls).length,0);
 assert.ok(!result.toolResults.some(t=>t.effect==='playback'));
});
test('复合请求不会因为 intent 字段错误丢掉记忆和音量动作',async t=>{
 fixture(t,{intent:'mixed',say:'记下了，我来找。',actions:[{type:'remember_taste'},{type:'volume',payload:{level:0.2}}],music_request:request('artist',{artist:'王菲',limit:2})});
 const result=await handleChatIntent('我爱王菲，帮我记着，今天耳朵让她承包，音量二成');
 assert.equal(result.nowPlaying.artist,'王菲');assert.equal(result.prefs.volume,0.2);
 assert.ok(result.message.text||result.controls.length);assert.ok(result.toolResults.some(a=>a.name==='playback_replace_and_play'));
});
test('当前曲目指代使用现有上下文而不是再次硬编码歌手表',async t=>{
 state.setNowPlaying({id:'ncm:2100',title:'红豆',artist:'王菲',source:'ncm',url:'/api/music/stream/ncm/2100'});
 const calls=fixture(t,body=>{
  assert.ok(body.messages.at(-1).content.includes('王菲'));
  return {intent:'mood_curate',say:'我找她别的作品。',music_request:request('artist',{artist:'王菲',limit:2})};
 });
 const result=await handleChatIntent('她还有什么好听的？给我接着排上');
 assert.equal(result.nowPlaying.artist,'王菲');assert.notEqual(result.nowPlaying.id,'ncm:2100');assert.ok(searches(calls).length);
});
test('低置信度不能靠模型猜目标自动播放',async t=>{
 const calls=fixture(t,{intent:'direct_play',say:'我不确定目标。',actions:[{type:'play_now'}],music_request:request('artist',{artist:'猜测歌手',confidence:0.3,question:'你想听哪位歌手？'})});
 const result=await handleChatIntent('来那个');
 assert.equal(result.nowPlaying.id,'ncm:100');assert.equal(searches(calls).length,0);assert.match(result.message.text,/不确定/);
});
test('纯音乐聊天没有结构化播放授权时不能根据候选或关键词动播放器',async t=>{
 const calls=fixture(t,{intent:'chat_only',say:'可以聊她的演唱。',play:[{title:'红豆',artist:'王菲'}],music_request:request('none')});
 const result=await handleChatIntent('我们聊聊王菲的音乐，不要点歌');
 assert.equal(result.nowPlaying.id,'ncm:100');assert.equal(searches(calls).length,0);assert.equal(result.queue.length,0);
});
test('语义层仍能执行非精确措辞的播放器控制',async t=>{
 fixture(t,{intent:'playback_control',say:'轻一点。',actions:[{type:'volume',payload:{delta:-0.1}}],music_request:request('none')});
 const result=await handleChatIntent('耳朵有点累了，把声音往下收一点');assert.equal(result.prefs.volume,0.4);assert.equal(result.nowPlaying.id,'ncm:100');
});

test('否定一个目标后明确换另一个，不被全句否定误拦',async t=>{
 const calls=fixture(t,{intent:'mixed',say:'换另一个。',music_request:request('artist',{artist:'王菲',exclude_artists:['周杰伦'],limit:2})});
 const result=await handleChatIntent('不要放周杰伦，换成王菲的作品');
 assert.equal(result.nowPlaying.artist,'王菲');assert.equal(result.queue.length,1);assert.ok(searches(calls).length);
});
test('候选全部违反排除约束时不能用它们补齐数量',async t=>{
 fixture(t,{intent:'mood_curate',say:'我来找。',play:[{title:'被排除作品',artist:'排除歌手'}],actions:[{type:'play_now'}],music_request:request('discovery',{queries:['氛围 纯音乐'],exclude_artists:['排除歌手'],limit:2})},[song(2301,'被排除作品','排除歌手')]);
 const result=await handleChatIntent('来点氛围音乐，不要排除歌手');
 assert.equal(result.nowPlaying.id,'ncm:100');assert.equal(result.queue.length,0);assert.equal(result.musicSearch?.found,false);
});
test('精确歌名含否定词不是禁止播放',async t=>{
 fixture(t,{intent:'chat_only',say:'好。'},[song(2310,'不要说话','陈奕迅')]);
 const result=await handleChatIntent('播放陈奕迅的《不要说话》');assert.equal(result.nowPlaying.title,'不要说话');
});
test('自动续播忽略模型历史歌手锚定，只入队且单歌手限一首',async t=>{
 const {prepareNextTrack}=await import('../server/router.js');
 fixture(t,{intent:'chat_only',say:'准备后续。',music_request:request('artist',{artist:'王菲',operation:'play_now',limit:2})});
 const next=await prepareNextTrack();assert.equal(next?.artist,'王菲');assert.equal(state.getNowPlaying().id,'ncm:100');assert.equal(state.getQueue().length,1);
});
test('语义输入的非法结构、数量、候选字段有闭合的校验边界',async()=>{
 const {normalizeMusicRequest}=await import('../server/agent-protocol.js');
 for(const value of [[],true,'play',{},request('execute',{command:'evil'}),request('artist',{artist:''})])assert.equal(normalizeMusicRequest(value)?.kind,'clarify');
 const value=normalizeMusicRequest(request('artist',{artist:'王菲',limit:100,queries:['王菲',null,{},'王菲'],exclude_artists:['另一位',null],command:'evil'}));
 assert.equal(value.limit,10);assert.deepEqual(value.queries,['王菲']);assert.deepEqual(value.exclude_artists,['另一位']);assert.ok(!('command' in value));
});

test('显式语义 none 覆盖模型矛盾候选，也能纠正误触发的本地线索',async t=>{
 const calls=fixture(t,{intent:'mood_curate',say:'这是一句问题。',actions:[{type:'play_now'}],play:[{title:'红豆',artist:'王菲'}],music_request:request('none')});
 const result=await handleChatIntent('播放这两个字是什么意思');
 assert.equal(result.nowPlaying.id,'ncm:100');assert.equal(searches(calls).length,0);
 assert.ok(!result.toolResults.some(t=>t.effect==='playback'));
});
test('已登录加点歌的复合句不能被状态咨询快捷路径截走',async t=>{
 const calls=fixture(t,{intent:'mood_curate',say:'来挑两首。',music_request:request('artist',{artist:'王菲',limit:2})});
 const result=await handleChatIntent('网易已经登录了，能帮我找两首王菲听吗？');
 assert.equal(result.nowPlaying.artist,'王菲');assert.ok(searches(calls).length);assert.notEqual(result.route,'music_status');
});
test('暂停当前播放同时添加待播不是互斥的传输动作',async t=>{
 fixture(t,{intent:'mixed',say:'暂停并添加待播。',actions:[{type:'pause'}],music_request:request('artist',{artist:'王菲',operation:'enqueue',limit:2})});
 const result=await handleChatIntent('先暂停，另往待播里加两首王菲');
 assert.equal(result.nowPlaying.id,'ncm:100');assert.equal(result.prefs.playbackPaused,true);assert.equal(result.queue.length,2);
 assert.deepEqual(result.toolResults.filter(t=>t.effect==='playback').map(t=>t.name),['playback_control','playback_queue_next']);
});
test('不允许入队的明确否定不能被语义结果绕过',async t=>{
 const calls=fixture(t,{say:'保持当前队列。',nativeTools:[],music_request:request('none')});
 const result=await handleChatIntent('不要放歌，也别加待播');
 assert.equal(result.nowPlaying.id,'ncm:100');assert.equal(result.queue.length,0);assert.equal(searches(calls).length,0);
});

test('单独的禁止入队同样覆盖模型错误，不要求同时出现禁止换歌',async t=>{
 const calls=fixture(t,{say:'不添加。',nativeTools:[],music_request:request('none')});
 const result=await handleChatIntent('别加待播');assert.equal(result.queue.length,0);assert.equal(searches(calls).length,0);
});
test('旧协议直播放动作缺失目标时澄清，不伪装已检索过',async t=>{
 const calls=fixture(t,{say:'你想听哪首或哪位歌手？',nativeTools:[],music_request:request('none')});
 const result=await handleChatIntent('那个帮我安排一下');assert.equal(searches(calls).length,0);assert.match(result.message.text,/哪首|哪位/);assert.equal(result.nowPlaying.id,'ncm:100');
});
test('HTTP聊天入口到语义规划、网易适配器、同源音频代理贯通',async t=>{
 const {createServer}=await import('../server/index.js');
 const server=createServer();await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 t.after(async()=>{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));});
 const calls=fixture(t,{intent:'chat_only',say:'我来找。',music_request:request('artist',{artist:'王菲',limit:2})});
 const base='http://127.0.0.1:'+server.address().port;
 const response=await nativeFetch(base+'/api/chat',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({message:'今夜让王菲承包我的耳朵'})});
 assert.equal(response.status,200);const data=await response.json();
 assert.equal(data.ok,true);assert.equal(data.route,'agent');assert.equal(data.musicSearch.found,true);assert.equal(data.nowPlaying.artist,'王菲');assert.equal(data.queue.length,1);
 assert.ok(searches(calls).length);assert.ok(data.traceId);
 const audio=await nativeFetch(base+data.nowPlaying.url);assert.equal(audio.status,200);assert.match(audio.headers.get('Content-Type'),/audio/);assert.equal(await audio.text(),'ID3fixture');
});
test('规划不依赖歌手名单、语言或固定示例措辞',async()=>{
 const {planAgentIntent}=await import('../server/intent-planner.js');
 for(let i=0;i<32;i++){
  const artist='未登记艺人-'+i+'-Á音';
  const plan=planAgentIntent({intent:'chat_only',say:'找找。',music_request:request('artist',{artist,operation:i%2?'enqueue':'replace',limit:1+i%10})},'Ω'+i+'给耳朵一点新鲜的');
  assert.equal(plan.curationRequest.artist,artist);assert.equal(plan.curationRequest.limit,1+i%10);assert.equal(plan.decision.actions.at(-1).type,i%2?'enqueue':'play_after_tts');
 }
});

test('非固定措辞的下一首属于播放器控制，none 不应抹掉 next',async t=>{
 state.setQueue([{id:'ncm:2400',title:'队列里的歌',artist:'队列歌手',url:'/api/music/stream/ncm/2400',source:'ncm'}]);
 fixture(t,{intent:'playback_control',say:'切到下一首。',actions:[{type:'next'}],music_request:request('none')});
 const result=await handleChatIntent('跳到下一曲可以吗');
 assert.equal(result.nowPlaying.id,'ncm:2400');assert.ok(result.toolResults.some(a=>a.name==='playback_control'&&a.args.action==='next'));
});

test('禁止下一首覆盖模型动作，不误消费已有队列',async t=>{
 state.setQueue([{id:'ncm:2401',title:'下一首',artist:'队列歌手',url:'/api/music/stream/ncm/2401',source:'ncm'}]);
 fixture(t,{say:'继续保持当前这首。',nativeTools:[],music_request:request('none')});
 const result=await handleChatIntent('别下一首，就现在这首');assert.equal(result.nowPlaying.id,'ncm:100');assert.equal(result.queue.length,1);
});
