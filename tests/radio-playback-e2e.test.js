import {mockNativeAgent,nativeTools,nativeSay,nativeResults,musicPlan} from './helpers/react-fixture.js';
import {receivePlayerEvent,PLAYER_EVENTS} from '../pwa/player-events.js';
import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'claudio-radio-e2e-'));
process.env.CLAUDIO_DATA_DIR=dir;process.env.CLAUDIO_ENV_PATH=path.join(dir,'.env');process.env.STATE_DB_PATH=path.join(dir,'state.json');
const {createServer}=await import('../server/index.js');const {state,StateStore}=await import('../server/state.js');const {config}=await import('../server/config.js');const {ncmClient}=await import('../server/ncm-service.js');const {memoryLearning}=await import('../server/memory-learning.js');const {reloadContext}=await import('../server/context.js');
const nativeFetch=globalThis.fetch;
const pause=()=>new Promise(r=>setTimeout(r,10));
test('HTTP/WS：先查再切播、连续30首跨歌手续播、换接口重试和断网可见',async t=>{
 const fresh=new StateStore(path.join(dir,'fresh.json'));state.data=fresh.data;state.filePath=fresh.filePath;state.archive=fresh.archive;state.updateOnboarding({status:'skipped',timezone:'Asia/Shanghai'});state.updatePrefs({quietRadio:true});
 Object.assign(config.deepseek,{channel:'custom',apiBase:'http://radio.fixture/v1',apiKey:'fixture',model:'fixture'});config.fish.apiKey='';reloadContext();t.mock.method(memoryLearning,'enqueue',()=>false);
 let mode='ok',gate=null,started,activeQuery='主题A';const searches=[],catalog=Array.from({length:120},(_,i)=>({id:4000+i,name:'全新曲目'+i,ar:[{name:'新音乐人'+i}],dt:180000}));
 t.mock.method(ncmClient,'request',async(name,p)=>{
  if(['cloudsearch','search'].includes(name)){searches.push({name,keyword:p.keywords,type:p.type});started?.();if(gate)await gate;if(mode==='timeout')throw Object.assign(Error('fixture timeout'),{code:'search_timeout'});if(mode==='empty-first'&&p.keywords==='初次无结果')return {result:{songs:[]}};return {result:{songs:catalog}};}
  if(name==='song_url_v1')return {data:[{url:'https://m1.music.126.net/fixture.mp3',code:200}]};return {};
 });
 const requests=mockNativeAgent(t,{respond:body=>{
  const results=nativeResults(body),automatic=body.messages[0].content.includes('本次为队列见底自动续播');
  if(!results.length)return nativeTools(['netease_search_tracks',{query:activeQuery,excludeRecent:true,limit:6}]);
  if(mode==='empty-first'&&results.length===1&&!results[0].ok)return nativeTools(['netease_search_tracks',{query:'扩大检索范围',excludeRecent:true,limit:6}]);
  const last=results.at(-1);if(!last.ok)return nativeSay(last.error.message);
  const search=results.findLast(r=>Array.isArray(r.data));
  if(last===search)return nativeTools([automatic?'playback_queue_next':'playback_replace_and_play',{tracks:search.data.map(({id})=>({id})),...(automatic?{}:{reason:'explicit style change'})}]);
  return nativeSay('已根据真实结果安排音乐。',['playback']);
 }});
 const server=createServer();await new Promise(r=>server.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+server.address().port;
 const events=[],ws=new WebSocket(base.replace('http:','ws:')+'/stream');ws.onmessage=e=>events.push(JSON.parse(e.data));await new Promise((r,j)=>{ws.onopen=r;ws.onerror=j;});
 t.after(async()=>{ws.close();server.closeAllConnections();await new Promise(r=>server.close(r));});
 const post=async(p,body={})=>{const res=await nativeFetch(base+p,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});assert.equal(res.status,200);return res.json();};
 const old={id:'ncm:1',title:'旧曲',artist:'旧艺人',source:'ncm',url:'/api/music/stream/ncm/1'};state.setNowPlaying(old);state.setQueue([{...old,id:'ncm:2',title:'旧队列'}]);
 let release;gate=new Promise(r=>release=r);t.after(()=>release());const ready=new Promise(r=>started=r),at=events.length,waiting=post('/api/chat',{message:'切换到新的音乐风格'});await ready;await pause();assert.equal(events.slice(at).some(e=>e.type==='chat_speech'),false);assert.equal(state.getNowPlaying().id,'ncm:1');release();gate=null;
 const changed=await waiting;assert.equal(changed.route,'agent');assert.ok(changed.musicSearch.found);assert.notEqual(changed.nowPlaying.id,'ncm:1');assert.ok(!changed.queue.some(t=>t.id==='ncm:2'));
 await pause();assert.ok(events.some(e=>e.type===PLAYER_EVENTS.replace));assert.ok(events.some(e=>e.type===PLAYER_EVENTS.play));
 const consumed=[];for(const e of events)receivePlayerEvent(e.type,e.payload,{renderNowPlaying:(track,queue,revision)=>consumed.push({track,queue,revision}),renderQueue:()=>{},logger:()=>{}});assert.ok(consumed.some(v=>v.track?.id===changed.nowPlaying.id));
 const played=[];for(let i=0;i<30;i++){const now=state.getNowPlaying();played.push(now);if(i<29)await post('/api/next',{expectedTrackId:now.id,expectedPlaybackRevision:state.getPlaybackRevision()});}
 assert.equal(new Set(played.map(t=>t.id)).size,30);for(let i=1;i<played.length;i++)assert.notEqual(played[i].artist,played[i-1].artist);
 const before=state.getNowPlaying().id;await post('/api/next',{expectedTrackId:'ncm:1',expectedPlaybackRevision:1});assert.equal(state.getNowPlaying().id,before);
 activeQuery='主题B';const switched=await post('/api/chat',{message:'换一种风格'});assert.notEqual(switched.nowPlaying.id,before);
 mode='empty-first';activeQuery='初次无结果';const recovered=await post('/api/chat',{message:'探索另一个方向'});assert.equal(recovered.musicSearch.found,true);assert.ok(searches.some(q=>q.keyword==='扩大检索范围'));
 mode='timeout';const unchanged=state.getNowPlaying().id,failure=await post('/api/chat',{message:'换歌'});assert.equal(failure.musicSearch.found,false);assert.equal(state.getNowPlaying().id,unchanged);assert.match(failure.message.text,/超时/);assert.ok(failure.toolResults.some(t=>!t.ok));
 console.log('RADIO_E2E '+JSON.stringify({played:played.length,uniqueTracks:new Set(played.map(t=>t.id)).size,uniqueArtists:new Set(played.map(t=>t.artist)).size,nativeTurns:requests.length,searchCalls:searches.length}));
});
