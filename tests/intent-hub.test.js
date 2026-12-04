import {mockNativeAgent,nativeTools,nativeSay,nativeResults,musicPlan} from './helpers/react-fixture.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'claudio-intent-e2e-'));
process.env.CLAUDIO_DATA_DIR=dir;process.env.CLAUDIO_ENV_PATH=path.join(dir,'.env');process.env.STATE_DB_PATH=path.join(dir,'state.json');
const {createServer}=await import('../server/index.js');
const {state,StateStore}=await import('../server/state.js');
const {config}=await import('../server/config.js');
const {ncmClient}=await import('../server/ncm-service.js');
const {memoryLearning}=await import('../server/memory-learning.js');
const {intentRouter}=await import('../server/router.js');
const {reloadContext}=await import('../server/context.js');
const {traceSnapshot}=await import('../server/perf.js');
const {localControl,classifyIntent,acceptsSuggestion}=await import('../server/intent.js');
const nativeFetch=globalThis.fetch;
const pause=()=>new Promise(r=>setTimeout(r,15));
const label=(intent,artists=[],tracks=[],mood='',sentiment='neutral',keywords=[])=>({intent,confidence:.96,entities:{artists,tracks,playlist_keywords:keywords,mood,scene:mood,sentiment},explicit_play:['SEARCH','RECOMMEND'].includes(intent)});

test('统一Agent全链路：HTTP/WS、零模型播控、先执行后语音、候选确认和可删除偏好',async t=>{
 state.data=new StateStore(path.join(dir,'empty')).data;state.updateOnboarding({status:'skipped'});
 Object.assign(config.deepseek,{channel:'custom',apiBase:'http://fixture.local/v1',apiKey:'fixture',model:'fixture'});
 Object.assign(config.fish,{apiKey:'fixture',apiBase:'http://voice.fixture/v1',referenceId:'fixture'});config.weather.apiKey='';config.feishu.appId='';
 reloadContext();t.mock.method(memoryLearning,'enqueue',()=>false);
 let plan=()=>nativeSay('我在，慢慢说。'),gate=null,started=null,searchCalls=0;
 t.mock.method(ncmClient,'request',async(name,p)=>{
  if(['cloudsearch','search'].includes(name)){searchCalls++;started?.();if(gate)await gate;return {result:{songs:[1,2,3].map(id=>({id:300+id,name:'曲目'+id,ar:[{name:'音乐人'+id}],dt:220000}))}};}
  if(name==='song_url_v1')return {data:[{url:'https://m1.music.126.net/fixture.mp3',code:200}]};return {};
 });
 const requests=mockNativeAgent(t,{respond:b=>plan(b)});
 const server=createServer();await new Promise(r=>server.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+server.address().port;
 const ws=new WebSocket(base.replace('http:','ws:')+'/stream'),events=[];ws.onmessage=e=>events.push(JSON.parse(e.data));await new Promise((r,j)=>{ws.onopen=r;ws.onerror=j;});
 t.after(async()=>{ws.close();server.closeAllConnections();await new Promise(r=>server.close(r));});
 const chat=async message=>(await nativeFetch(base+'/api/chat',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({message})})).json();
 const original={id:'ncm:901',title:'当前曲',artist:'当前歌手',url:'/api/music/stream/ncm/901',source:'ncm'};state.setNowPlaying(original);state.setQueue([{...original,id:'ncm:902',title:'下一曲',url:'/api/music/stream/ncm/902'}]);
 for(const message of ['下一首','暂停','音量小一点'])assert.equal((await chat(message)).intent,'CONTROL');assert.equal(requests.length,0);
 plan=musicPlan({query:'任意主题',mode:'replace'});let release;gate=new Promise(r=>release=r);const ready=new Promise(r=>started=r),at=events.length;
 const pending=chat('来点新的主题音乐');await ready;await pause();assert.equal(events.slice(at).some(e=>e.type==='chat_speech'),false);assert.equal(state.getNowPlaying().id,'ncm:902');release();gate=null;
 const result=await pending;assert.equal(result.route,'agent');assert.equal(result.nowPlaying.id,'ncm:301');assert.ok(result.toolResults.some(t=>t.name==='playback_replace_and_play'&&t.ok));
 await pause();assert.ok(events.slice(at).some(e=>e.type==='chat_speech'));assert.ok(events.some(e=>e.type==='play_now'));
 const current=state.getNowPlaying().id;plan=musicPlan({query:'另一主题',mode:'stage',args:{excludeRecent:false}});await chat('探索一下另一主题');assert.equal(state.getNowPlaying().id,current);assert.ok(state.getPendingCandidates());
 const before=requests.length;await chat('确认播放');assert.equal(requests.length,before);assert.equal(state.getNowPlaying().id,current);assert.equal(state.getPendingCandidates(),null);
 plan=b=>nativeResults(b).length?nativeSay('记下你的偏好。'):nativeTools(['update_preference',{genres:['重金属'],sentiment:'negative'}]);await chat('我不喜欢重金属');
 assert.deepEqual(state.getMusicAvoidance().exclude_genres,['重金属']);const fact=state.listPersonalMemory({}).items.find(x=>x.value==='重金属');state.deletePersonalMemory({id:fact.id,revision:state.getMemoryRevision()});assert.deepEqual(state.getMusicAvoidance().exclude_genres,[]);
 plan=()=>nativeSay('我听着，你慢慢说。');const count=searchCalls;await chat('今天工作很累');assert.equal(searchCalls,count);assert.equal(state.getNowPlaying().id,current);
 assert.ok(requests.filter(r=>r.tools).every(r=>r.tools.some(t=>t.function.name==='manage_queue')));assert.ok(requests.every(r=>!r.messages[0].content.includes('你是意图分类器')));
 console.log('NATIVE_AGENT_E2E '+JSON.stringify({modelTurns:requests.length,searchCalls,playerEvents:events.filter(e=>['play_now','queue_updated','candidates_staged'].includes(e.type)).map(e=>e.type)}));
});

test('本地规则不会把歌手/曲风闲聊误判为播控；超时/异常JSON安全降级',async()=>{
 for(const text of ['下一首','暂停一下','继续吧','声音大一点','声音小点','收藏','不喜欢这首'])assert.ok(localControl(text),text);
 for(const text of ['我不喜欢说唱','暂停这个话题','最近迷上草东','声音小点的歌有什么'])assert.equal(localControl(text),null,text);
 assert.ok(acceptsSuggestion('好啊'));assert.equal(acceptsSuggestion('好啊但今天老板好烦'),false);
 const started=performance.now();assert.equal((await classifyIntent('来一首歌',{timeoutMs:30,requestJson:()=>new Promise(()=>{})})).intent,'CHAT');assert.ok(performance.now()-started<100);
 assert.equal((await classifyIntent('随便聊聊',{requestJson:async()=>({nonsense:true})})).intent,'CHAT');
});

test('候选TTL与重启持久化，过期不能确认；旧信号不能绕过记忆epoch',()=>{
 const store=new StateStore(path.join(dir,'ttl.json'));const value=store.setPendingSuggestion({artist:'A',tracks:[{id:'ncm:903',source:'ncm',url:'/api/music/stream/ncm/903'}],mode:'queue_next'});
 assert.equal(new StateStore(store.filePath).getPendingSuggestion().id,value.id);assert.equal(store.getPendingSuggestion(value.expiresAt+1),null);
 const message=store.addMessage({role:'user',text:'喜欢草东没有派对'}),epoch=store.getMemoryEpoch();store.deletePersonalMemory({all:true,revision:store.getMemoryRevision()});
 assert.equal(store.recordMusicSignal({name:'草东没有派对',sentiment:'positive',sourceId:message.id,expectedEpoch:epoch}),false);
});
