import {mockNativeAgent,nativeTools,nativeSay,nativeResults,musicPlan} from './helpers/react-fixture.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'claudio-queue-'));
process.env.CLAUDIO_DATA_DIR=dir;process.env.CLAUDIO_ENV_PATH=path.join(dir,'.env');process.env.STATE_DB_PATH=path.join(dir,'state.json');
const {StateStore}=await import('../server/state.js');
const {createTools}=await import('../server/tools/index.js');
const {localControl}=await import('../server/intent.js');
const {createRadioContinuation}=await import('../server/radio-continuation.js');
const track=(id,title='Song '+id,artist='Artist '+id)=>({id:'ncm:'+id,title,artist,source:'ncm',url:'/api/music/stream/ncm/'+id,durationSec:id*10,radioAuto:false});
let serial=0;
function setup(){const store=new StateStore(path.join(dir,'case-'+serial++));store.setNowPlaying(track(99));store.setQueue([track(1,'Zulu','C'),track(2,'Alpha','A'),track(3,'Bravo','B')]);const events=[];let interactions=0;const tools=createTools({store,broadcast:(type,payload)=>events.push({type,payload}),onInteraction:()=>interactions++});return {store,tools,events,interactions:()=>interactions};}
const ids=s=>s.getQueue().map(t=>t.id);
const edit=(s,args)=>s.tools.run('manage_queue',{expectedRevision:s.store.getQueueRevision(),...args});
test('Agent queue tools are registered, read is non-mutating, clear preserves current audio state',async()=>{const s=setup(),current=s.store.getNowPlaying(),revision=s.store.getPlaybackRevision();const read=await s.tools.run('get_queue',{});assert.equal(read.ok,true);assert.equal(read.data.queue.length,3);assert.equal(s.events.length,0);const result=await edit(s,{action:'clear'});assert.equal(result.ok,true);assert.deepEqual(ids(s.store),[]);assert.deepEqual(s.store.getNowPlaying(),current);assert.equal(s.store.getPlaybackRevision(),revision);assert.equal(s.store.getPrefs().playbackPaused,false);assert.equal(s.store.isQueueRefillBlocked(),true);assert.equal(s.interactions(),1);assert.equal(s.events[0].type,'queue_updated');assert.equal(s.events[0].payload.queueRevision,s.store.getQueueRevision());});
test('remove, move, explicit permutation and stable title/artist/duration ordering',async()=>{const s=setup();assert.equal((await edit(s,{action:'move',position:3,to:1})).ok,true);assert.deepEqual(ids(s.store),['ncm:3','ncm:1','ncm:2']);assert.equal((await edit(s,{action:'sort',by:'title'})).ok,true);assert.deepEqual(ids(s.store),['ncm:2','ncm:3','ncm:1']);assert.equal((await edit(s,{action:'reorder',order:[3,1,2]})).ok,true);assert.deepEqual(ids(s.store),['ncm:1','ncm:2','ncm:3']);await edit(s,{action:'sort',by:'artist',direction:'desc'});assert.deepEqual(ids(s.store),['ncm:1','ncm:3','ncm:2']);await edit(s,{action:'sort',by:'duration'});assert.deepEqual(ids(s.store),['ncm:1','ncm:2','ncm:3']);await edit(s,{action:'reverse'});assert.deepEqual(ids(s.store),['ncm:3','ncm:2','ncm:1']);await edit(s,{action:'remove',trackId:'ncm:2'});assert.deepEqual(ids(s.store),['ncm:3','ncm:1']);assert.equal(s.store.getNowPlaying().id,'ncm:99');});
test('invalid, missing and stale arguments never mutate or broadcast',async()=>{const s=setup(),before=JSON.stringify(s.store.getQueue()),rev=s.store.getQueueRevision();for(const args of [{action:'remove',position:0},{action:'remove',position:4},{action:'remove',trackId:'ncm:88'},{action:'move',position:1,to:4},{action:'reorder',order:[1,1,3]},{action:'reorder',order:[1,2]},{action:'sort',by:'bogus'},{action:'clear',surprise:true},{action:'remove',position:1,trackId:'ncm:1'}]){const r=await edit(s,args);assert.equal(r.ok,false,JSON.stringify(args));}assert.equal((await s.tools.run('manage_queue',{action:'clear'})).ok,false);assert.equal((await s.tools.run('manage_queue',{action:'clear',expectedRevision:rev-1})).error.code,'queue_conflict');assert.equal(JSON.stringify(s.store.getQueue()),before);assert.equal(s.events.length,0);});
test('queue revision survives reload and changes on every writer',()=>{const s=setup(),rev=s.store.getQueueRevision();s.store.enqueue(track(4));assert.ok(s.store.getQueueRevision()>rev);const next=s.store.getQueueRevision();s.store.shiftNextTrack();assert.ok(s.store.getQueueRevision()>next);assert.equal(new StateStore(s.store.filePath).getQueueRevision(),s.store.getQueueRevision());});
test('clear cancels in-flight refill and does not allow silent refilling until a new request',async()=>{const s=setup();s.store.setQueue([]);let resolve,started;const gate=new Promise(r=>resolve=r),ready=new Promise(r=>started=r);let calls=0;const refill=createRadioContinuation({store:s.store,run:async()=>{calls++;started();await gate;return {ok:true,data:{tracks:[track(4),track(5),track(6)]}}}});const pending=refill();await ready;await edit(s,{action:'clear'});resolve();assert.deepEqual(await pending,[]);assert.deepEqual(await refill(),[]);assert.deepEqual(ids(s.store),[]);assert.equal(calls,1);await s.tools.run('control_player',{action:'enqueue',tracks:[track(7)]});assert.equal(s.store.isQueueRefillBlocked(),false);});
test('Chinese queue commands route locally, with negation/questions kept read-only',()=>{for(const text of ['清空播放队列','把待播列表清理一下','删除队列第2首','把队列第三首移到第一首','待播按歌手排序','按歌名排序队列','把队列倒序','把《Alpha》移到队列第一首','按3、1、2的顺序排列队列'])assert.equal(localControl(text)?.type,'manage_queue',text);for(const text of ['不要清空队列','怎么清空队列','清空队列是什么意思','播放《清空队列》','只聊聊队列排序'])assert.notEqual(localControl(text)?.type,'manage_queue',text);assert.equal(localControl('看看播放队列')?.type,'get_queue');});

test('HTTP and natural-language commands share the same queue boundary and revision conflicts',async t=>{
 const {createServer}=await import('../server/index.js'),{state}=await import('../server/state.js'),{config}=await import('../server/config.js'),{memoryLearning}=await import('../server/memory-learning.js');
 t.mock.method(memoryLearning,'enqueue',()=>false);Object.assign(config.deepseek,{channel:'custom',apiBase:'http://queue.fixture/v1',apiKey:'fixture'});let edit={action:'remove',position:2};const wireFetch=globalThis.fetch;mockNativeAgent(t,{transport:wireFetch,respond:body=>{const rows=nativeResults(body);if(!rows.length)return nativeTools(['get_queue',{}]);if(rows.length===1)return nativeTools(['manage_queue',{...edit,expectedRevision:rows[0].data.queueRevision}]);return nativeSay(rows.at(-1).data.reply||'已从队列移除。');}});state.updateOnboarding({status:'skipped'});state.setNowPlaying(track(99));state.setQueue([track(1),track(2),track(3)]);
 const server=createServer({authToken:'queue-fixture'});await new Promise(r=>server.listen(0,'127.0.0.1',r));t.after(()=>new Promise(r=>{server.closeAllConnections();server.close(r);}));
 const base='http://127.0.0.1:'+server.address().port,headers={'X-Claudio-Token':'queue-fixture','Content-Type':'application/json'};
 const get=await fetch(base+'/api/queue',{headers}).then(r=>r.json());assert.equal(get.queue.length,3);
 assert.equal((await fetch(base+'/api/queue',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'})).status,403);
 const manual=await fetch(base+'/api/queue',{method:'POST',headers,body:JSON.stringify({action:'move',position:3,to:1,expectedRevision:get.queueRevision})});assert.equal(manual.status,200);assert.deepEqual(ids(state),['ncm:3','ncm:1','ncm:2']);
 const stale=await fetch(base+'/api/queue',{method:'POST',headers,body:JSON.stringify({action:'clear',expectedRevision:get.queueRevision})});assert.equal(stale.status,409);assert.equal(state.getQueue().length,3);
 const post=async text=>fetch(base+'/api/chat',{method:'POST',headers,body:JSON.stringify({text})}).then(r=>r.json());
 const result=await post('删除队列第2首');assert.equal(result.route,'agent');assert.deepEqual(ids(state),['ncm:3','ncm:2']);assert.ok(result.message.text.includes('移除'));
 const current=state.getNowPlaying();edit={action:'clear'};await post('清空播放队列');assert.equal(state.getQueue().length,0);assert.deepEqual(state.getNowPlaying(),current);assert.equal(state.isQueueRefillBlocked(),true);
 const refill=await fetch(base+'/api/radio/next-batch',{method:'POST',headers}).then(r=>r.json());assert.equal(refill.added,0);
});
test('native agent reads actual queue, calls registered mutation, and only reports actual success',async()=>{
 const {createIntentRouter}=await import('../server/intent-router.js'),{chatWithTools}=await import('../server/deepseek.js'),{config}=await import('../server/config.js');
 const s=setup();const before={...config.deepseek};Object.assign(config.deepseek,{channel:'custom',apiBase:'http://fixture.invalid/v1',apiKey:'fixture',model:'fixture'});
 const reply=()=>({result:{},finish(text){this.result.message={text};}});let step=0;
 const router=createIntentRouter({store:s.store,broadcast:()=>{},reply,classify:()=>{throw Error('queue must bypass general classification')},toolChat:args=>chatWithTools({...args,registry:s.tools,fetchImpl:async(_,options)=>{
  const request=JSON.parse(options.body);assert.deepEqual(request.tools.map(t=>t.function.name),['get_queue','manage_queue']);
  let delta;if(step++===0)delta={tool_calls:[{index:0,id:'read',function:{name:'get_queue',arguments:'{}'}}]};
  else if(step===2){const snapshot=JSON.parse(request.messages.find(m=>m.role==='tool').content).data;delta={tool_calls:[{index:0,id:'edit',function:{name:'manage_queue',arguments:JSON.stringify({action:'reorder',order:[3,1,2],expectedRevision:snapshot.queueRevision})}}]};}
  else delta={content:'已按歌手排列。'};
  return new Response('data: '+JSON.stringify({choices:[{delta}]})+'\n\ndata: [DONE]\n\n',{headers:{'Content-Type':'text/event-stream'}});
 }})});
 try{const response=await router.handle('把队列中的B歌手排最前面，其他保持原样');assert.equal(step,3);assert.deepEqual(ids(s.store),['ncm:3','ncm:1','ncm:2']);assert.ok(response.message.text.includes('已按指定顺序'));assert.equal(response.ok,true);
 const noWrite=createIntentRouter({store:s.store,broadcast:()=>{},reply,toolChat:async()=>({say:'已经清空啦',toolResults:[]})});const missing=await noWrite.handle('把队列中的B歌手排最前面');assert.equal(missing.ok,false);assert.ok(missing.message.text.includes('还没有修改'));assert.equal(s.store.getQueue().length,3);
 }finally{Object.assign(config.deepseek,before);}
});
test('last removal blocks refill, duplicate titles and stale cancelled tools cannot mutate',async()=>{
 const s=setup();s.store.setQueue([track(1,'same'),track(2,'same')]);assert.equal((await edit(s,{action:'remove',title:'same'})).ok,false);
 await edit(s,{action:'remove',position:2});await edit(s,{action:'remove',position:1});assert.equal(s.store.isQueueRefillBlocked(),true);
 s.store.setQueue([track(3)]);const result=await s.tools.run('manage_queue',{action:'clear',expectedRevision:s.store.getQueueRevision()},{valid:()=>false});assert.equal(result.error.code,'cancelled');assert.equal(s.store.getQueue().length,1);
});

test('manual queue controls expose all supported order choices and a non-destructive confirmation',()=>{
 const html=fs.readFileSync(new URL('../pwa/index.html',import.meta.url),'utf8');
 for(const choice of ['title','artist','duration','reverse'])assert.ok(html.includes('<option value="'+choice+'">'),choice);
 for(const id of ['queue-clear','queue-clear-confirm','queue-clear-yes','queue-clear-no','queue-sort','queue-status'])assert.ok(html.includes('id="'+id+'"'),id);
 assert.ok(html.includes('aria-live="polite"'));assert.ok(html.includes('当前歌曲继续播放'));
});

test('clearing while a pending next request waits for songs must not stop the current track',async t=>{
 const {state}=await import('../server/state.js'),{config}=await import('../server/config.js'),{playNextInQueue,editPlaybackQueue}=await import('../server/router.js'),{ncmClient}=await import('../server/ncm-service.js');
 Object.assign(config.deepseek,{channel:'custom',apiBase:'http://queue.fixture/v1',apiKey:'fixture'});mockNativeAgent(t,{respond:musicPlan({query:'background',mode:'next'})});state.setNowPlaying(track(99));state.updatePrefs({quietRadio:true});state.setQueue([],{refillBlocked:false});
 let started,release;const ready=new Promise(r=>started=r),gate=new Promise(r=>release=r);
 t.mock.method(ncmClient,'request',async()=>{started();await gate;return {result:{playlists:[]}};});
 const next=playNextInQueue();await ready;
 const clear=await editPlaybackQueue({action:'clear',expectedRevision:state.getQueueRevision()});assert.equal(clear.ok,true);release();await next;
 assert.equal(state.getNowPlaying()?.id,'ncm:99');assert.equal(state.getQueue().length,0);
});
