import {mockIntentFetch} from './helpers/intent-fixture.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'claudio-artist-curation-'));
process.env.CLAUDIO_DATA_DIR=dir;process.env.CLAUDIO_ENV_PATH=path.join(dir,'.env');process.env.STATE_DB_PATH=path.join(dir,'state.json');
const {parseCurationRequest,parseMusicRequest}=await import('../server/music-intent.js');
const {handleChatIntent}=await import('../server/router.js');
const {config}=await import('../server/config.js');
const {state,StateStore}=await import('../server/state.js');
const {ncmClient,NcmError}=await import('../server/ncm-service.js');
const {getRecommendTracks}=await import('../server/adapters/ncm.js');
const original='换周杰伦的歌单吧 你觉得哪几首配得上今晚的夜？';
const song=(id,name,artist='周杰伦')=>({id,name,ar:[{name:artist}],dt:240000});
function fixture(t,rows){const calls=[];t.mock.method(ncmClient,'request',async(name,params)=>{calls.push({name,...params});if(['cloudsearch','search'].includes(name))return {result:{songs:typeof rows==='function'?rows(params):rows}};if(name==='song_url_v1')return {data:[{url:'https://m1.music.126.net/artist-fixture.mp3',code:200}]};return {}});mockIntentFetch(t,async()=>new Response('ID3fixture',{headers:{'Content-Type':'audio/mpeg'}}));return calls;}
test.beforeEach(()=>{state.data=new StateStore(path.join(dir,'fresh')).data;config.music.provider='netease';config.ncm.cookie='fixture-login-only';Object.assign(config.deepseek,{apiKey:'native-fixture',channel:'custom',apiBase:'http://native.fixture/v1'});config.deepseek.channel='official';config.fish.apiKey='';config.weather.apiKey='';config.feishu.appId='';state.updatePrefs({quietRadio:true});state.setNowPlaying({id:'ncm:100',title:'旧歌',artist:'周杰伦',url:'/api/music/stream/ncm/100',source:'ncm'});state.setQueue([])});
test('截图原句提取歌手、夜晚场景与多首意图，而非整句精确搜索',()=>{const request=parseCurationRequest(original);assert.equal(request?.artist,'周杰伦');assert.equal(request.scene,'夜晚');assert.ok(request.limit>=3);assert.ok(request.queries.every(q=>q.includes('周杰伦')));assert.equal(parseMusicRequest(original),null)});
test('歌手作品请求与精确歌名区分，林俊杰不能丢失',()=>{for(const [input,artist] of [['放周杰伦的歌','周杰伦'],['推荐几首林俊杰适合夜晚的歌','林俊杰'],['想听陈奕迅的歌曲','陈奕迅'],['帮我找Taylor Swift的歌单','Taylor Swift']]){assert.equal(parseCurationRequest(input)?.artist,artist,input);assert.equal(parseMusicRequest(input),null,input)}assert.deepEqual(parseMusicRequest('播放《夜曲》周杰伦'),{query:'夜曲 周杰伦',title:'夜曲',artist:'周杰伦'})});
test('否定、聊天和咨询歌单不自动换歌',()=>{for(const input of ['先别换周杰伦的歌单','不要放周杰伦的歌','我不想听周杰伦的歌','聊聊周杰伦的歌单','你喜欢周杰伦的歌吗？','周杰伦的歌单怎么创建？','不用推荐林俊杰适合夜晚的歌'])assert.equal(parseCurationRequest(input),null,input)});
test('真实聊天路由把歌手传给内置搜索，过滤翻唱和旧曲，排入多首队列',async t=>{const calls=fixture(t,[song(100,'旧歌'),song(101,'夜色翻唱','周杰伦翻唱'),song(102,'无关夜晚','其他歌手'),song(103,'夜曲'),song(104,'夜的第七章'),song(105,'晴天')]);const result=await handleChatIntent(original);assert.equal(result.nowPlaying.artist,'周杰伦');assert.notEqual(result.nowPlaying.id,'ncm:100');assert.ok(result.queue.length>=2,'歌单不能只选一首');assert.ok([result.nowPlaying,...result.queue].every(t=>t.artist==='周杰伦'));const searches=calls.filter(c=>['cloudsearch','search'].includes(c.name));assert.ok(searches.length);assert.ok(searches.every(c=>c.keywords.includes('周杰伦')&&!c.keywords.includes('你觉得')));assert.ok(calls.every(c=>c.name!=='recommend_songs'));assert.equal(result.musicSearch.artist,'周杰伦');assert.equal(result.musicSearch.found,true)});
test('场景查询为空时降级到同歌手作品，不落到无关每日推荐',async t=>{const calls=fixture(t,p=>p.keywords==='周杰伦'?[song(201,'夜曲'),song(202,'晴天'),song(203,'星晴')]:[]);const tracks=await getRecommendTracks({artist:'周杰伦',queries:['周杰伦 夜晚'],limit:3});assert.equal(tracks.length,3);assert.ok(tracks.every(t=>t.artist==='周杰伦'));assert.ok(calls.some(c=>c.keywords==='周杰伦'));assert.ok(calls.every(c=>c.name!=='recommend_songs'))});
test('连续歌手歌单不重复当前歌曲、近期记录和已排队录音',async t=>{fixture(t,Array.from({length:14},(_,i)=>song(301+i,'作品'+i)));const first=await handleChatIntent('换周杰伦的歌单');const used=new Set([first.nowPlaying,...first.queue].map(t=>t.id));const second=await handleChatIntent('换周杰伦的歌单');assert.ok(second.nowPlaying);assert.ok([second.nowPlaying,...second.queue].every(t=>!used.has(t.id)))});
test('歌手无匹配时保留原播放和队列，提示不是权限错误',async t=>{fixture(t,[song(402,'别人的歌','其他歌手')]);const queued={id:'ncm:403',title:'原队列',artist:'其他歌手',url:'/api/music/stream/ncm/403'};state.setQueue([queued]);const result=await handleChatIntent(original);assert.equal(result.nowPlaying.id,'ncm:100');assert.equal(result.queue[0].id,queued.id);assert.match(result.message.text,/周杰伦/);assert.doesNotMatch(result.message.text,/可能.*权限|补充歌手|未登录/);assert.equal(result.musicSearch.found,false)});
test('有结果但无完整权限与网络故障分别提示，不伪装搜索无结果',async t=>{fixture(t,[song(501,'夜曲')]);t.mock.method(ncmClient,'request',async name=>['cloudsearch','search'].includes(name)?{result:{songs:[song(501,'夜曲')]}}:{data:[{url:null,code:-110}]});const denied=await handleChatIntent(original);assert.match(denied.message.text,/完整播放权限/);assert.equal(denied.musicSearch.error,'permission_denied');t.mock.method(ncmClient,'request',async()=>{throw new NcmError('网易云服务连接失败','unavailable')});const network=await handleChatIntent(original);assert.match(network.message.text,/连接失败/);assert.equal(network.musicSearch.error,'unavailable')});

function modelFixture(t,decision,rows) {
  const previous={...config.deepseek};config.deepseek.channel='custom';config.deepseek.apiBase='http://127.0.0.1:9/v1';config.deepseek.apiKey='local-test-not-real';
  t.after(()=>Object.assign(config.deepseek,previous));
  const calls=fixture(t,rows);
  mockIntentFetch(t,async(url,options)=>{if(options?.method==='POST'){calls.push({name:'ai',prompt:JSON.parse(options.body).messages.at(-1).content});return new Response(JSON.stringify({choices:[{message:{content:JSON.stringify(decision)}}]}),{headers:{'Content-Type':'application/json'}})}return new Response('ID3fixture',{headers:{'Content-Type':'audio/mpeg'}})});
  return calls;
}
test('模型误判只聊天或下一首时仍执行歌手检索，而非播放旧队列',async t=>{
 for(const decision of [{intent:'chat_only',actions:[],say:'我不能搜索歌'}, {intent:'mood_curate',actions:[{type:'next'}],say:'下一首'}]){
  state.setQueue([{id:'ncm:999',title:'旧队列',artist:'不相关歌手',url:'/api/music/stream/ncm/999'}]);
  const calls=modelFixture(t,decision,[song(601,'作品甲'),song(602,'作品乙'),song(603,'作品丙'),song(604,'作品丁'),song(605,'作品戊'),song(606,'作品己')]);
  const result=await handleChatIntent(original);assert.equal(result.nowPlaying.artist,'周杰伦');assert.notEqual(result.nowPlaying.id,'ncm:999');assert.ok(calls.some(c=>c.name==='cloudsearch'));assert.ok(calls.some(c=>c.name==='ai'&&c.prompt.includes('周杰伦')));assert.doesNotMatch(result.message.text,/不能搜索/);
 }
});
test('模型推荐别的歌手必须丢弃，正确候选保留并补足所需首数',async t=>{
 const calls=modelFixture(t,{intent:'mood_curate',say:'已推荐',actions:[{type:'play_after_tts'}],play:[{title:'别人的歌',artist:'其他歌手'},{title:'夜曲',artist:'周杰伦'}]},[song(701,'夜曲'),song(702,'晴天'),song(703,'星晴')]);
 const result=await handleChatIntent(original);assert.equal(result.nowPlaying.title,'夜曲');assert.equal(result.queue.length,2);assert.ok(calls.some(c=>c.name==='ai'));assert.ok(calls.filter(c=>c.keywords).every(c=>c.keywords.includes('周杰伦')&&!c.keywords.includes('别人的歌')));
});
test('接受联合署名中的指定歌手，不接受名字包含歌手的翻唱账号',async t=>{
 fixture(t,[{id:801,name:'合作录音',ar:[{name:'合作歌手'},{name:'周杰伦'}],dt:240000},song(802,'翻唱录音','周杰伦翻唱')]);
 const tracks=await getRecommendTracks({artist:'周杰伦',limit:3});assert.equal(tracks.length,1);assert.equal(tracks[0].id,'ncm:801');
});
test('明确三首和一首遵守数量，不总是固定两首',async t=>{
 fixture(t,Array.from({length:12},(_,i)=>song(901+i,'作品'+i)));
 const three=await handleChatIntent('推荐三首周杰伦的歌');assert.equal(three.queue.length,2);
 const one=await handleChatIntent('放一首周杰伦的歌');assert.equal(one.queue.length,0);assert.equal(one.nowPlaying.artist,'周杰伦');
});

test('一个模型候选无权限不会中断其他候选的验证',async t=>{
 const {resolveTrackList}=await import('../server/router.js');fixture(t,[]);
 t.mock.method(ncmClient,'request',async(name,params)=>{if(['cloudsearch','search'].includes(name))return {result:{songs:[song(params.keywords.includes('不可播')?1001:1002,params.keywords.includes('不可播')?'不可播':'夜曲')]}};if(name==='song_url_v1')return {data:[params.id==='1001'?{url:null,code:-110}:{url:'https://m1.music.126.net/available.mp3',code:200}]};return {}});
 const tracks=await resolveTrackList([{title:'不可播',artist:'周杰伦'},{title:'夜曲',artist:'周杰伦'}],[],{artist:'周杰伦',limit:3});assert.equal(tracks.length,1);assert.equal(tracks[0].title,'夜曲');
});

test('礼貌请求、量词和演唱关系不混入歌手名',()=>{
 for(const input of ['能不能推荐几首周杰伦的歌','请你帮我找一些周杰伦的歌','换一个周杰伦的歌单','放周杰伦唱的歌','播放周杰伦演唱的歌曲','帮我挑几首周杰伦的经典歌'])assert.equal(parseCurationRequest(input)?.artist,'周杰伦',input);
});
test('命中曲目立即播放，联合录音不会被完整艺人字符串误拦',async t=>{
 const rows=[song(1101,'其它作品'),{id:1102,name:'合作作品',ar:[{name:'合作歌手'},{name:'周杰伦'}],dt:240000},song(1103,'另一首')];
 const calls=modelFixture(t,{intent:'mood_curate',say:'推荐合作作品',actions:[{type:'play_after_tts'}],play:[{id:'ncm:1102',title:'合作作品',artist:'周杰伦'}]},rows);
 const result=await handleChatIntent('推荐三首周杰伦的歌');assert.equal(result.nowPlaying.id,'ncm:1101');assert.equal(result.queue.length,2);const ai=calls.find(c=>c.name==='ai');assert.ok(ai.prompt.includes('sessionFocus'));assert.ok(ai.prompt.includes('周杰伦'));assert.ok(result.queue.some(track=>track.title==='合作作品'));
});

for(const [input,artist] of [
 ['来点周杰伦的曲子','周杰伦'],['来几首周杰伦的曲子','周杰伦'],
 ['给我来一点陈奕迅的曲目','陈奕迅'],['请放两首王菲唱的曲子','王菲'],
 ['帮我推荐三首周深的单曲','周深'],['来点Taylor Swift的曲子听听','Taylor Swift'],
 ['推荐几首林俊杰适合学习的曲子','林俊杰']
])test('口语作品请求提取真实歌手，不把曲子/曲目/单曲当成歌名：'+input,()=>{
 const request=parseCurationRequest(input);assert.equal(request?.artist,artist);assert.equal(parseMusicRequest(input),null);
 assert.ok(request.queries.every(q=>q.includes(artist)));assert.ok(request.queries.every(q=>!/(?:曲子|曲目|单曲)/.test(q)));
});
test('截图原句走真实歌手搜索，模型只聊天也不丢失播放动作',async t=>{
 const calls=modelFixture(t,{intent:'chat_only',say:'你可以告诉我具体歌名。',actions:[],play:[]},[song(1201,'夜曲'),song(1202,'晴天'),song(1203,'星晴')]);
 const result=await handleChatIntent('来点周杰伦的曲子');
 const searches=calls.filter(c=>['cloudsearch','search'].includes(c.name));
 assert.ok(searches.length>0,'不能只问 LLM，必须实际搜索');assert.ok(searches.every(c=>c.keywords==='周杰伦'));
 assert.equal(result.musicSearch?.artist,'周杰伦');assert.equal(result.musicSearch?.found,true);
 assert.equal(result.nowPlaying.artist,'周杰伦');assert.notEqual(result.nowPlaying.id,'ncm:100');assert.equal(result.queue.length,2);
 assert.doesNotMatch(result.message.text,/补充歌手|告诉我具体歌名|可能受曲库/);
});
test('口语作品请求的无结果必须保留歌手语境，而非要求再补歌手',async t=>{
 modelFixture(t,{intent:'direct_play',say:'准备播放',actions:[{type:'play_after_tts'}],play:[]},[]);
 const result=await handleChatIntent('来点周杰伦的曲子');
 assert.equal(result.musicSearch?.artist,'周杰伦');assert.equal(result.musicSearch?.found,false);
 assert.equal(result.nowPlaying.id,'ncm:100');assert.match(result.message.text,/周杰伦/);assert.doesNotMatch(result.message.text,/补充歌手|可能受曲库|未登录/);
});
test('口语作品请求不吞掉精确歌名、否定指令或普通聊天',()=>{
 for(const input of ['不要放周杰伦的曲子','先别推荐王菲的单曲','我不想听陈奕迅的曲目','周杰伦的曲子真好听','聊聊周杰伦的曲子','听我说，周杰伦的曲子很好听','不要给我来点周杰伦的曲子'])assert.equal(parseCurationRequest(input),null,input);
 assert.equal(parseCurationRequest('播放周杰伦的《夜曲》'),null);
 assert.equal(parseMusicRequest('播放周杰伦的《夜曲》').title,'夜曲');
});
test('泛化曲子推荐不能把“好听”误当歌手',()=>{
 const request=parseCurationRequest('来点好听的曲子');assert.ok(request);assert.equal(request.artist,undefined);assert.equal(request.label,'新推荐');
});
