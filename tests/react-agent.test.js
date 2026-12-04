import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
const root=fs.mkdtempSync(path.join(os.tmpdir(),'claudio-react-'));
process.env.CLAUDIO_DATA_DIR=root;process.env.CLAUDIO_ENV_PATH=path.join(root,'absent.env');process.env.STATE_DB_PATH=path.join(root,'state.json');
const {createAgent,parsePlaybackFastPath}=await import('../server/agent.js');
const {StateStore}=await import('../server/state.js');
const {createTools}=await import('../server/tools/index.js');
const {receivePlayerEvent,PLAYER_EVENTS}=await import('../pwa/player-events.js');
const {createQueueRefill}=await import('../pwa/queue-refill.js');
const {filterAndDiversifyTracks}=await import('../server/music-diversity.js');
const track=(id,artist='Artist '+id)=>({id:'ncm:'+id,title:'Recording '+id,artist,source:'ncm',url:'/api/music/stream/ncm/'+id,durationSec:180});
const calls=(...items)=>({role:'assistant',content:'uncommitted private draft',tool_calls:items.map(([name,args],i)=>({id:'c'+i,type:'function',function:{name,arguments:JSON.stringify(args)}}))});
const final=(say='已核实本轮结果。',requires=['retrieval'])=>({role:'assistant',content:JSON.stringify({requires,say})});
let serial=0;
function harness({turn,search=async()=>[track(1),track(2)],assess=async()=>({requiresAction:false}),...options}={}){
 const store=new StateStore(path.join(root,'test-'+(++serial)+'.json')),events=[],spoken=[],logs=[];
 const registry=createTools({store,broadcast:(...e)=>events.push(e)},{search,playlist:async keyword=>({title:keyword,tracks:await search(keyword)}),lyrics:search,topSongs:search});
 const agent=createAgent({store,registry,turn,assess,context:async()=>({systemPrompt:'test context',userPrompt:'test input'}),broadcast:(...e)=>events.push(e),logger:s=>logs.push(s),reply:()=>({update:s=>spoken.push(s),finish:s=>spoken.push(s),result:{}}),...options});
 return {store,registry,agent,events,spoken,logs};
}

test('only unambiguous transport commands bypass the unified tool loop',async()=>{
 assert.equal(parsePlaybackFastPath('暂停').action,'pause');
 for(const text of ['讨论某个新主题','好听但不合主题','变得明亮但不要太急','清空队列','喜欢这种风格','别暂停，继续找'])assert.equal(parsePlaybackFastPath(text),null);
 const h=harness({turn:()=>{throw Error('must not call model');}});h.store.setNowPlaying(track(99));
 const start=performance.now();const result=await h.agent.handle('暂停');assert.equal(result.route,'direct');assert.ok(performance.now()-start<100);assert.equal(h.store.getPrefs().playbackPaused,true);
});

test('full tool exposure, real discovery/staging before speech, no playback interruption',async()=>{
 let step=0;const h=harness({turn:async args=>{
  assert.equal(args.tools.length,h.registry.entries.size);
  if(step++===0)return calls(['netease_search_tracks',{query:'an arbitrary theme'}]);
  if(step===2){assert.equal(h.spoken.length,0);assert.equal(args.messages.at(-1).role,'tool');return calls(['stage_candidates',{label:'theme',reason:'explore',tracks:[{id:'ncm:1'}]}]);}
  assert.equal(args.toolChoice,'none');const response=final('发现了真实曲目。',['retrieval','stage']);args.onContent(response.content,false);return response;
 }});
 h.store.setNowPlaying(track(99));h.store.setQueue([track(98)]);const revision=h.store.getPlaybackRevision();
 const result=await h.agent.handle('探索一个音乐主题');assert.equal(result.route,'agent');assert.equal(result.steps,3);assert.equal(h.store.getPlaybackRevision(),revision);assert.equal(h.store.getQueue()[0].id,'ncm:98');assert.equal(h.store.getPendingCandidates().tracks[0].id,'ncm:1');assert.ok(h.spoken.every(t=>!t.includes('private draft')));assert.match(h.logs[0],/^\[AGENT\] steps=3 tools=/);
 let modelCalled=false;const accept=createAgent({store:h.store,registry:h.registry,turn:()=>{modelCalled=true;throw Error();},reply:()=>({update(){},finish(){},result:{}}),logger:()=>{}});
 const start=performance.now();await accept.handle('确认播放');assert.equal(modelCalled,false);assert.ok(performance.now()-start<100);assert.equal(h.store.getNowPlaying().id,'ncm:99');assert.equal(h.store.getQueue()[0].id,'ncm:1');assert.equal(h.store.getPendingCandidates(),null);
});

test('semantic promise correction invokes a tool once, never speaks a dangling draft',async()=>{
 let step=0,audits=0;const draft='我先替你核对一下外面的曲库。';
 const h=harness({assess:async({text})=>{audits++;assert.equal(text,draft);return {requiresAction:true};},turn:async args=>{
  if(step++===0)return final(draft,[]);
  if(step===2){assert.match(args.messages.at(-1).content,/运行时纠偏/);return calls(['netease_search_tracks',{query:'novelty'}]);}
  return final();
 }});const r=await h.agent.handle('了解一个主题');assert.equal(r.route,'agent');assert.equal(audits,1);assert.ok(!h.spoken.includes(draft));assert.ok(r.toolResults.some(t=>t.name==='netease_search_tracks'&&t.ok));
});

test('a repeatedly unsupported claim fails visibly and correction is bounded',async()=>{
 let turns=0,audits=0;const h=harness({assess:async()=>{audits++;return {requiresAction:true};},turn:async()=>{turns++;return final('我会去处理。',[]);}});const r=await h.agent.handle('一个请求');assert.equal(r.route,'agent_error');assert.equal(r.steps,2);assert.equal(turns,2,'one correction only');assert.equal(audits,2,'audits do not consume tool turns');assert.ok(h.events.some(e=>e[0]==='service_error'));assert.ok(!h.spoken.includes('我会去处理。'));
});

test('empty/failing retrieval is structured and may retry another interface',async()=>{
 let attempt=0,step=0;const h=harness({search:async()=>{if(attempt++===0)throw Object.assign(Error('network'),{code:'search_timeout'});return [track(3)];},turn:async args=>{
  if(step++===0)return calls(['netease_search_tracks',{query:'first phrasing'}]);
  if(step===2){const result=JSON.parse(args.messages.at(-1).content);assert.equal(result.ok,false);assert.equal(result.error.code,'search_timeout');return calls(['netease_search_lyrics',{lyricsQuery:'other phrasing'}]);}
  return final();
 }});const r=await h.agent.handle('音乐线索');assert.equal(r.route,'agent');assert.equal(r.toolResults[0].ok,false);assert.equal(r.toolResults[1].ok,true);
});

test('three rounds inherit structured constraints; explicit reset clears old focus',async()=>{
 const queries=[];const h=harness({search:async q=>{queries.push(q);return [track(5)];}});
 for(const [i,term] of ['color','texture','pulse'].entries()){
  let step=0;const agent=createAgent({store:h.store,registry:h.registry,context:async()=>({systemPrompt:'',userPrompt:JSON.stringify(h.store.getSessionFocus())}),reply:()=>({update(){},finish(){},result:{}}),logger:()=>{},turn:async args=>{
   if(step++===0){for(const old of ['color','texture','pulse'].slice(0,i))assert.ok(args.messages[1].content.includes(old));return calls(['update_session_focus',{mode:'merge',activeTheme:'theme',requiredConstraints:{queryTerms:[term]}}],['netease_search_tracks',{query:'find'}]);}
   return final();
  }});await agent.handle('continuation '+i);
 }
 assert.deepEqual(h.store.getSessionFocus().requiredConstraints.queryTerms,['color','texture','pulse']);assert.match(queries[2],/color texture pulse/);
 await h.registry.run('update_session_focus',{mode:'reset',activeTheme:'new theme'}, {store:h.store});assert.deepEqual(h.store.getSessionFocus().requiredConstraints.queryTerms,[]);assert.equal(h.store.getPendingCandidates(),null);
});

test('candidate TTL is five minutes and expiration removes focus reference',async()=>{
 const h=harness();const v=h.store.stageCandidates({label:'test',tracks:[track(9)],reason:'test'});assert.equal(v.expiresAt-v.createdAt,300000);assert.equal(h.store.getPendingCandidates(v.expiresAt+1),null);assert.equal(h.store.getSessionFocus().pendingCandidates,null);
});

test('all playback names reject invented tracks and trust canonical metadata only',async()=>{
 const h=harness();h.store.setNowPlaying(track(99));const ctx={store:h.store,requireProvenance:true,catalogue:new Map([[track(1).id,track(1)]]),broadcast:(...e)=>h.events.push(e)};
 for(const name of ['playback_replace_and_play','playback_queue_next'])assert.equal((await h.registry.run(name,{tracks:[{id:'ncm:777'}],...(name==='playback_replace_and_play'?{reason:'test'}:{})},ctx)).error.code,'unverified_track');
 const result=await h.registry.run('playback_replace_and_play',{tracks:[{id:'ncm:1',title:'forged',url:'https://evil.invalid'}],reason:'test'},ctx);assert.equal(result.ok,true);assert.equal(h.store.getNowPlaying().title,'Recording 1');assert.equal(h.store.getQueue().length,0);
 const handled=[];for(const [type,payload] of h.events)receivePlayerEvent(type,payload,{renderNowPlaying:()=>handled.push(type),renderQueue:()=>handled.push(type),logger:()=>{}});
 for(const type of Object.values(PLAYER_EVENTS))assert.ok(handled.includes(type),type);
});

test('five automatic refill batches diversify artists and never replay the old list',async()=>{
 const h=harness();h.store.setNowPlaying(track(90,'initial'));
 const played=[];
 for(let round=0;round<5;round++){
  const pool=Array.from({length:12},(_,n)=>track(round*20+n+100,'Group '+n%6));let step=0;
  const registry=createTools({store:h.store},{search:async()=>pool});
  const agent=createAgent({store:h.store,registry,context:async()=>({systemPrompt:'',userPrompt:''}),reply:()=>({update(){},finish(){},result:{}}),logger:()=>{},turn:async()=>{
   if(step++===0)return calls(['netease_search_tracks',{query:'new range'}]);
   if(step===2)return calls(['playback_queue_next',{tracks:pool.map(({id})=>({id}))}]);
   return final('续播已安排。',['playback']);
  }});
  const result=await agent.handle('scheduled',{automatic:true});assert.equal(result.route,'agent');const batch=[...h.store.getQueue()];assert.ok(batch.length);assert.equal(new Set(batch.map(t=>t.artist)).size,batch.length);
  for(const t of batch){assert.notEqual(played.at(-1)?.artist,t.artist);assert.ok(!played.some(p=>p.id===t.id));h.store.setNowPlaying(t);played.push(t);}h.store.setQueue([]);
 }
 assert.equal(h.store.getPlayHistory().length,played.length+1);
});

test('cooldown relaxation cannot turn a nonempty valid pool into silence',()=>{
 const h=harness();h.store.setNowPlaying(track(90,'same'));
 const candidates=[track(1,'same'),track(2,'same')];const result=filterAndDiversifyTracks(candidates,h.store,{ensurePlayable:true});assert.ok(result.length);assert.equal(result.length,1);
 h.store.recordMusicSignal({});
});

test('low-water frontend refills coalesce and back off; clearing inhibits refill',async()=>{
 let requests=0,release,time=0;const refill=createQueueRefill({now:()=>time,request:()=>{requests++;return new Promise(r=>{release=r;});}});
 const snapshot={trackId:'1',queueRevision:1,remaining:1};const first=refill.check(snapshot);await refill.check(snapshot);assert.equal(requests,1);release({ok:true});await first;await refill.check(snapshot);assert.equal(requests,1);time=16000;const again=refill.check(snapshot);release({ok:true});await again;assert.equal(requests,2);await refill.check({...snapshot,blocked:true});assert.equal(requests,2);
});

test('stale in-flight discovery cannot stage or replace a newer interaction',async()=>{
 let valid=true,release,step=0;const h=harness({search:()=>new Promise(r=>release=r),turn:async()=>step++?final():calls(['netease_search_tracks',{query:'first'}])});const result=h.agent.handle('pending',{valid:()=>valid});while(!release)await new Promise(r=>setTimeout(r,1));valid=false;release([track(1)]);assert.equal((await result).route,'superseded');assert.equal(h.store.getPendingCandidates(),null);assert.equal(h.store.getSessionFocus().lastDiscoveredTracks.length,0);assert.equal(h.spoken.length,0);
});


test('paused queue-next remains paused and does not replace the current track',async()=>{
 let step=0;const h=harness({turn:async()=>step++===0?calls(['netease_search_tracks',{query:'new batch'}]):step===2?calls(['playback_queue_next',{tracks:[{id:'ncm:1'}]}]):final('已排入待播。',['playback'])});
 h.store.setNowPlaying(track(99));h.store.updatePrefs({playbackPaused:true});const result=await h.agent.handle('先暂停，留到后面');assert.equal(result.route,'agent');assert.equal(h.store.getNowPlaying().id,'ncm:99');assert.equal(h.store.getPrefs().playbackPaused,true);assert.equal(h.store.getQueue()[0].id,'ncm:1');
});
test('volume plus retrieval does not prematurely close the loop before playback',async()=>{
 let step=0;const h=harness({turn:async()=>step++===0?calls(['playback_control',{action:'volume',value:.2}],['netease_search_tracks',{query:'new style'}]):step===2?calls(['playback_replace_and_play',{tracks:[{id:'ncm:1'}],reason:'explicit style'}]):final('已切换并调小音量。',['playback'])});
 h.store.setNowPlaying(track(99));const result=await h.agent.handle('换风格，音量调低');assert.equal(result.route,'agent');assert.equal(result.steps,3);assert.equal(h.store.getPrefs().volume,.2);assert.equal(h.store.getNowPlaying().id,'ncm:1');
});
test('async playback activation is awaited and rejection returns a visible tool failure',async()=>{
 const h=harness();h.store.setNowPlaying(track(99));const result=await h.registry.run('playback_replace_and_play',{tracks:[{id:'ncm:1'}],reason:'test'},{requireProvenance:true,catalogue:new Map([['ncm:1',track(1)]]),activate:async()=>{await new Promise(r=>setTimeout(r,5));throw Error('player unavailable');}});
 assert.equal(result.ok,false);assert.equal(result.error.code,'tool_error');
});


test('internal read evidence supports state replies and is supplied to semantic audit',async()=>{
 let turn=0,audits=0;
 const h=harness({turn:async()=>turn++===0?calls(['get_queue',{}]):final('这是当前待播列表。',['state']),assess:async args=>{
  audits++;assert.equal(args.executedTools.length,1);assert.equal(args.executedTools[0].name,'get_queue');assert.equal(args.executedTools[0].ok,true);assert.equal(args.executedTools[0].effect,'read');assert.ok(args.executedTools[0].data);return {requiresAction:false};
 }});h.store.setQueue([track(99)]);const r=await h.agent.handle('查看待播');assert.equal(r.route,'agent');assert.equal(r.steps,2);assert.equal(audits,1);assert.ok(h.spoken.includes('这是当前待播列表。'));
});
test('internal state evidence never substitutes for external catalogue evidence',async()=>{
 let turn=0;const h=harness({turn:async()=>turn++===0?calls(['get_queue',{}]):final('外部曲库已经核实。',['retrieval'])});
 const r=await h.agent.handle('外部音乐信息');assert.equal(r.route,'agent_error');assert.equal(r.error.code,'execution_evidence_missing');assert.ok(!h.spoken.includes('外部曲库已经核实。'));
});
test('semantic correction allows three work rounds plus the reserved final answer',async()=>{
 let turn=0,audits=0;const h=harness({assess:async()=>{audits++;return {requiresAction:true};},turn:async args=>{
  turn++;if(turn===1)return final('我去确认外部记录。',[]);
  if(turn===2)return calls(['netease_search_tracks',{query:'first phrasing'}]);
  if(turn===3)return calls(['netease_search_lyrics',{lyricsQuery:'refined phrasing'}]);
  assert.equal(args.toolChoice,'none');return final('已通过两种检索交叉确认。',['retrieval']);
 },maxSteps:3});const r=await h.agent.handle('确认一段音乐');assert.equal(r.route,'agent');assert.equal(r.steps,4);assert.equal(turn,4);assert.equal(audits,1);assert.equal(r.toolResults.filter(t=>t.catalogue).length,2);
});
test('ordinary conversation remains possible without music tools or fabricated evidence',async()=>{
 let audits=0;const h=harness({turn:async()=>final('很高兴见到你。',[]),assess:async args=>{audits++;assert.deepEqual(args.executedTools,[]);return {requiresAction:false};}});
 const r=await h.agent.handle('聊聊吧');assert.equal(r.route,'agent');assert.equal(r.steps,1);assert.equal(r.toolResults.length,0);assert.equal(audits,1);assert.ok(h.spoken.includes('很高兴见到你。'));
});

test('server state snapshot is valid internal evidence, never external catalogue evidence',async()=>{
 let audits=0;const h=harness({turn:async args=>{
  assert.match(args.messages[0].content,/server_snapshot/);return final('播放器保留着当前曲目。',['state']);
 },assess:async args=>{audits++;assert.equal(args.contextEvidence[0].source,'server_snapshot');assert.equal(args.contextEvidence[0].data.nowPlaying.id,'ncm:99');return {requiresAction:false};}});
 h.store.setNowPlaying(track(99));const r=await h.agent.handle('打个招呼');assert.equal(r.route,'agent');assert.equal(r.toolResults.length,0);assert.equal(audits,1);
});
