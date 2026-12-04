import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const root=fs.mkdtempSync(path.join(os.tmpdir(),'claudio-tool-budget-'));
process.env.CLAUDIO_DATA_DIR=root;process.env.CLAUDIO_ENV_PATH=path.join(root,'absent.env');process.env.STATE_DB_PATH=path.join(root,'state.json');
const {createAgent}=await import('../server/agent.js');
const {StateStore}=await import('../server/state.js');
const {createTools}=await import('../server/tools/index.js');
const track=id=>({id:'ncm:'+id,title:'Recording '+id,artist:'Artist '+id,source:'ncm',url:'/api/music/stream/ncm/'+id,durationSec:180});
const call=(id,name,args)=>({role:'assistant',content:null,tool_calls:[{id,type:'function',function:{name,arguments:JSON.stringify(args)}}]});
const final=say=>({role:'assistant',content:JSON.stringify({requires:['retrieval','stage'],say})});
function harness(turn,options={}){
 const store=new StateStore(path.join(root,Math.random()+'.json')),spoken=[],events=[];
 store.setNowPlaying(track(90));store.setQueue([track(91)]);
 const registry=createTools({store,broadcast:(...e)=>events.push(e)},{search:async query=>query.includes('English')?[track(2)]:[track(1)]});
 const agent=createAgent({store,registry,turn,context:async()=>({systemPrompt:'fixture',userPrompt:'再推荐一些类似的说唱，中文英文都行'}),assess:async()=>({requiresAction:false}),reply:()=>({update:s=>spoken.push(s),finish:s=>spoken.push(s),result:{}}),broadcast:(...e)=>events.push(e),logger:()=>{},...options});
 return {store,agent,spoken,events};
}

test('bilingual recommendations complete focus, state, two searches, then stage without budget error',async()=>{
 let steps=0;
 const h=harness(async()=>{
  steps++;
  if(steps===1)return call('focus','update_session_focus',{mode:'merge',activeTheme:'说唱'});
  if(steps===2)return call('read','get_queue',{});
  if(steps===3)return call('zh','netease_search_tracks',{query:'中文说唱'});
  if(steps===4)return call('en','netease_search_tracks',{query:'English rap'});
  if(steps===5)return call('stage','stage_candidates',{label:'中英文说唱',tracks:[{id:'ncm:1'},{id:'ncm:2'}],reason:'核实后的推荐'});
  return final('已找到两首候选，当前播放保持不变。');
 });
 const result=await h.agent.handle('再推荐一些类似的说唱，中文英文都行');
 assert.equal(result.route,'agent',JSON.stringify(result.error));
 assert.deepEqual(h.store.getPendingCandidates()?.tracks.map(t=>t.id),['ncm:1','ncm:2']);
 assert.equal(h.store.getNowPlaying().id,'ncm:90');
 assert.ok(!h.spoken.some(s=>/预算/.test(s)));
});

test('gateway tool call during final-only response preserves staged results instead of generic budget error',async()=>{
 let steps=0;
 const h=harness(async()=>{
  steps++;
  if(steps===1)return call('search','netease_search_tracks',{query:'rap'});
  if(steps===2)return call('stage','stage_candidates',{label:'说唱',tracks:[{id:'ncm:1'}],reason:'真实推荐'});
  return call('unexpected','playback_replace_and_play',{tracks:[{id:'ncm:1'}],reason:'must not run'});
 });
 const result=await h.agent.handle('再推荐一些类似的说唱');
 assert.equal(result.route,'agent',JSON.stringify(result.error));
 assert.equal(h.store.getNowPlaying().id,'ncm:90');
 assert.equal(h.store.getPendingCandidates()?.tracks.length,1);
 assert.ok(h.spoken.some(s=>/Recording 1/.test(s)),'receipt-backed recommendation survives a malformed final response');
 assert.ok(!h.spoken.some(s=>/预算|已播放|已切换/.test(s)));
});

test('repeated read loops terminate with bounded, non-success feedback',async()=>{
 let requests=0;const h=harness(async()=>{requests++;return call('read-'+requests,'get_queue',{});});
 const r=await h.agent.handle('再推荐一些类似的说唱');
 assert.equal(requests,7,'six work rounds plus one reserved final response');
 assert.equal(r.route,'agent_error');assert.equal(r.partial,true);assert.equal(r.stopReason,'final_tool_violation');
 assert.equal(h.store.getPendingCandidates(),null);assert.equal(h.store.getNowPlaying().id,'ncm:90');
 assert.match(h.spoken.at(-1),/未能完成推荐/);assert.doesNotMatch(h.spoken.at(-1),/预算|已找到|已播放/);
});

test('oversized batches execute no partial subset and explain unfinished work',async()=>{
 const h=harness(async()=>({role:'assistant',content:null,tool_calls:Array.from({length:9},(_,i)=>call('c'+i,'playback_control',{action:'volume',value:.1}).tool_calls[0])}));
 const before=h.store.getPrefs().volume,r=await h.agent.handle('推荐说唱');
 assert.equal(r.stopReason,'tool_call_limit');assert.equal(r.toolResults.length,0);assert.equal(h.store.getPrefs().volume,before);assert.equal(r.route,'agent_error');
 assert.doesNotMatch(h.spoken.at(-1),/预算/);
});

test('call-count limit is independent of the per-round cap',async()=>{
 let requests=0;const h=harness(async()=>{requests++;return {role:'assistant',content:null,tool_calls:Array.from({length:8},(_,i)=>call('c'+requests+'-'+i,'get_queue',{}).tool_calls[0])};});
 const r=await h.agent.handle('推荐说唱');assert.equal(requests,4);assert.equal(r.toolResults.length,24);assert.equal(r.partial,true);assert.equal(h.store.getNowPlaying().id,'ncm:90');
});

test('verified results across both languages are retained when the final gateway response violates tool_choice',async()=>{
 let steps=0;const h=harness(async()=>{
  steps++;
  if(steps===1)return call('zh','netease_search_tracks',{query:'中文说唱'});
  if(steps===2)return call('en','netease_search_tracks',{query:'English rap'});
  return call('unexpected','playback_replace_and_play',{tracks:[{id:'ncm:1'}],reason:'must not run'});
 },{maxSteps:2});
 const r=await h.agent.handle('再推荐一些类似的说唱');
 assert.equal(r.route,'agent');assert.equal(r.partial,true);assert.deepEqual(h.store.getPendingCandidates().tracks.map(t=>t.id),['ncm:1','ncm:2']);
 assert.equal(h.store.getNowPlaying().id,'ncm:90');assert.match(h.spoken.at(-1),/Recording 1/);assert.match(h.spoken.at(-1),/Recording 2/);
});

test('cancelled final response cannot stage or announce verified discoveries',async()=>{
 let valid=true,steps=0;const h=harness(async()=>{if(++steps===1)return call('search','netease_search_tracks',{query:'rap'});valid=false;return call('late','get_queue',{});},{maxSteps:1});
 const r=await h.agent.handle('推荐说唱',{valid:()=>valid});
 assert.equal(h.store.getPendingCandidates(),null);assert.equal(h.spoken.length,0);assert.notEqual(r.route,'agent');
});

test('completed playback survives final-response failure without replaying side effects',async()=>{
 let steps=0;const h=harness(async()=>{
  if(++steps===1)return call('search','netease_search_tracks',{query:'rap'});
  if(steps===2)return call('play','playback_replace_and_play',{tracks:[{id:'ncm:1'}],reason:'explicit play'});
  return call('late','playback_replace_and_play',{tracks:[{id:'ncm:2'}],reason:'must not run'});
 });
 const r=await h.agent.handle('播放一首说唱');assert.equal(r.route,'agent');assert.equal(r.partial,true);
 assert.equal(h.store.getNowPlaying().id,'ncm:1');assert.equal(r.toolResults.filter(t=>t.name==='playback_replace_and_play').length,1);
 assert.match(h.spoken.at(-1),/Recording 1/);assert.doesNotMatch(h.spoken.at(-1),/未改变|预算/);
});

test('typed stream call-limit errors preserve actual discoveries',async()=>{
 let steps=0;const h=harness(async()=>{if(++steps===1)return call('search','netease_search_tracks',{query:'rap'});throw Object.assign(Error('工具调用数量超限'),{code:'tool_call_limit'});});
 const r=await h.agent.handle('推荐说唱');assert.equal(r.route,'agent');assert.equal(r.partial,true);assert.equal(h.store.getPendingCandidates().tracks[0].id,'ncm:1');assert.doesNotMatch(h.spoken.at(-1),/超限|预算/);
});

test('verified staged results survive a final model network outage',async()=>{
 let step=0;const h=harness(async()=>{if(++step===1)return call('search','netease_search_tracks',{query:'rap'});if(step===2)return call('stage','stage_candidates',{label:'rap',tracks:[{id:'ncm:1'}],reason:'verified'});throw Object.assign(Error('offline'),{code:'ai_network_error'});});
 const r=await h.agent.handle('推荐说唱');assert.equal(r.route,'agent');assert.equal(r.stopReason,'final_response_unavailable');assert.match(h.spoken.at(-1),/Recording 1/);assert.doesNotMatch(h.spoken.at(-1),/预算|已播放/);
});
