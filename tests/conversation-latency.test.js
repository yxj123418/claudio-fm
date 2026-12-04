import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const root=fs.mkdtempSync(path.join(os.tmpdir(),'claudio-conversation-latency-'));
process.env.CLAUDIO_DATA_DIR=root;
process.env.CLAUDIO_ENV_PATH=path.join(root,'absent.env');
process.env.STATE_DB_PATH=path.join(root,'state.json');
const {createAgent}=await import('../server/agent.js');
const {StateStore}=await import('../server/state.js');
const {createTools}=await import('../server/tools/index.js');

// A complete dialogue envelope is available before the upstream stream closes.
// Auditing it must overlap that tail, not become a second serial model wait.
test('greeting semantic audit overlaps the upstream stream tail',async()=>{
 const store=new StateStore(path.join(root,'greeting.json'));
 const spoken=[];let audits=0,auditStartedBeforeEnd=false,modelEnded=false;
 const content=JSON.stringify({requires:[],say:'下午好呀。'});
 const agent=createAgent({store,registry:createTools({store}),
  context:async()=>({systemPrompt:'test',userPrompt:'下午好啊'}),
  reply:()=>({update:s=>spoken.push(s),finish:s=>spoken.push(s),result:{}}),logger:()=>{},
  assess:async()=>{audits++;auditStartedBeforeEnd=!modelEnded;return {requiresAction:false};},
  turn:async({onContent})=>{
   onContent(content,false);
   await new Promise(r=>setTimeout(r,40));
   modelEnded=true;return {role:'assistant',content};
  }
 });
 const result=await agent.handle('下午好啊');
 assert.equal(result.route,'agent');
 assert.equal(audits,1,'one audit, not duplicated paid requests');
 assert.ok(auditStartedBeforeEnd,'greeting was buffered until the whole model request ended, then a second model request started serially');
 assert.ok(spoken.includes('下午好呀。'));
});

const pause=ms=>new Promise(r=>setTimeout(r,ms));
const deferred=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve};};
function fixture({turn,assess,valid=()=>true}={}){
 const store=new StateStore(path.join(root,Math.random()+'.json')),spoken=[];
 const agent=createAgent({store,registry:createTools({store}),turn,assess,
  context:async()=>({systemPrompt:'test',userPrompt:'下午好啊'}),logger:()=>{},
  reply:()=>({update:s=>spoken.push(s),finish:s=>spoken.push(s),result:{}})});
 return {agent,spoken,run:()=>agent.handle('下午好啊',{valid})};
}
const final=say=>({role:'assistant',content:JSON.stringify({requires:[],say})});

test('audited greeting speaks while the remaining reply is still under review',async t=>{
 const lead='下午好呀。',text=lead+'今天过得怎么样？',tail=deferred(),first=deferred();
 t.after(()=>tail.resolve());let audits=0;
 const h=fixture({turn:async({onContent})=>{onContent('{"requires":[],"say":"'+lead,false);await pause(10);return final(text);},
  assess:async({text})=>{audits++;if(text!==lead){first.resolve();await tail.promise;}return {requiresAction:false};}});
 const pending=h.run();await first.promise;await pause(5);
 assert.deepEqual(h.spoken,[lead],'only the reviewed prefix is public, not the unreviewed tail');
 tail.resolve();const result=await pending;
 assert.equal(result.route,'agent');assert.equal(audits,2);assert.equal(h.spoken.at(-1),text);
});

test('even an approved prefix stays private when a later chunk calls a tool',async()=>{
 let calls=0,reads=0;
 const h=fixture({assess:async()=>({requiresAction:false}),turn:async({onContent})=>{
  if(calls++===0){onContent('{"requires":[],"say":"下午好呀。',false);await pause(10);assert.equal(h.spoken.length,0);
   reads++;return {role:'assistant',content:null,tool_calls:[{id:'read',type:'function',function:{name:'get_queue',arguments:'{}'}}]};}
  assert.equal(h.spoken.length,0);return final('已读取当前队列。');
 }});
 const result=await h.run();assert.equal(result.route,'agent');assert.equal(reads,1);assert.ok(!h.spoken.includes('下午好呀。'));
});

test('unreviewed false claim is corrected without discarding an already safe greeting',async()=>{
 let turn=0;const lead='下午好呀。',unsafe='我已经播放了新歌。',approved=deferred();
 const h=fixture({turn:async({onContent})=>{if(turn++)return final('你想聊点什么？');onContent('{"requires":[],"say":"'+lead,false);await pause(5);return final(lead+unsafe);},
  assess:async({text})=>{if(text.includes(unsafe)){await pause(10);return {requiresAction:true};}approved.resolve();return {requiresAction:false};}});
 const result=await h.run();assert.equal(result.route,'agent');assert.ok(h.spoken.every(s=>!s.includes(unsafe)));
 assert.equal(h.spoken.at(-1),lead+'\n你想聊点什么？');
});

test('cancelled request cannot publish reviewed text after the audit resolves',async t=>{
 const gate=deferred(),started=deferred();t.after(()=>gate.resolve());let valid=true;
 const h=fixture({valid:()=>valid,turn:async()=>final('下午好呀。'),assess:async()=>{started.resolve();await gate.promise;return {requiresAction:false};}});
 const pending=h.run();await started.promise;valid=false;gate.resolve();await pending;assert.deepEqual(h.spoken,[]);
});

test('failed speculative review falls back to the complete reply review',async()=>{
 const lead='下午好呀。',text=lead+'很高兴见到你。';
 const h=fixture({turn:async({onContent})=>{onContent('{"requires":[],"say":"'+lead,false);await pause(5);return final(text);},
  assess:async({text})=>{if(text===lead)throw Error('fixture outage');return {requiresAction:false};}});
 assert.equal((await h.run()).route,'agent');assert.equal(h.spoken.at(-1),text);
});

test('fast full review does not wait for a slow speculative prefix',async t=>{
 const gate=deferred();t.after(()=>gate.resolve());const lead='下午好呀。',text=lead+'欢迎回来。';
 const h=fixture({turn:async({onContent})=>{onContent('{"requires":[],"say":"'+lead,false);return final(text);},
  assess:async({text})=>{if(text===lead)await gate.promise;return {requiresAction:false};}});
 const result=await Promise.race([h.run(),pause(200).then(()=>{throw Error('blocked by speculative prefix');})]);
 assert.equal(result.route,'agent');assert.equal(h.spoken.at(-1),text);
});

test('a non-streaming or single-sentence greeting uses exactly one semantic review',async()=>{
 let audits=0;const h=fixture({turn:async()=>final('下午好呀。'),assess:async()=>{audits++;return {requiresAction:false};}});
 assert.equal((await h.run()).route,'agent');assert.equal(audits,1);
});


test('real HTTP/WS greeting emits text and TTS before its tail review finishes',async t=>{
 const {state}=await import('../server/state.js'),{createServer}=await import('../server/index.js');
 const {config}=await import('../server/config.js'),{memoryLearning}=await import('../server/memory-learning.js');
 const {stopSpeechStreams}=await import('../server/tts-stream.js');
 const nativeFetch=globalThis.fetch,mainTail=deferred(),auditTail=deferred(),prefixStarted=deferred(),tailStarted=deferred();
 const lead='下午好呀。',tail='今天过得怎么样？',wire=[],counts={main:0,audit:0,tts:0};
 const sse=content=>new Response('data: '+JSON.stringify({choices:[{delta:{content}}]})+'\n\ndata: [DONE]\n\n',{headers:{'Content-Type':'text/event-stream'}});
 state.data=new StateStore(path.join(root,'http.json')).data;state.updateOnboarding({status:'skipped'});state.updatePrefs({autoDj:false,quietRadio:false});
 Object.assign(config.deepseek,{channel:'custom',apiBase:'http://chat.fixture.invalid/v1',apiKey:'fixture',model:'qa'});
 Object.assign(config.fish,{apiBase:'http://speech.fixture.invalid',apiKey:'fixture',referenceId:'fixture',localFallback:false});
 t.mock.method(memoryLearning,'enqueue',()=>false);
 t.mock.method(globalThis,'fetch',async(url,options)=>{
  if(String(url).startsWith('http://speech.fixture.invalid')){counts.tts++;return new Response(fs.readFileSync(new URL('./fixtures/tts-tone.mp3',import.meta.url)),{headers:{'Content-Type':'audio/mpeg'}});}
  assert.ok(String(url).startsWith('http://chat.fixture.invalid'),'no real network call');
  const body=JSON.parse(options.body);
  if(!body.tools){
   counts.audit++;const draft=JSON.parse(body.messages.at(-1).content).draft;
   if(draft===lead)prefixStarted.resolve();else{tailStarted.resolve();await auditTail.promise;}
   return sse('{"requiresAction":false}');
  }
  counts.main++;
  return new Response(new ReadableStream({async start(controller){
   const chunk=text=>controller.enqueue(Buffer.from('data: '+JSON.stringify({choices:[{delta:{content:text}}]})+'\n\n'));
   chunk('{"requires":[],"say":"'+lead);await mainTail.promise;chunk(tail+'"}');
   controller.enqueue(Buffer.from('data: [DONE]\n\n'));controller.close();
  }}),{headers:{'Content-Type':'text/event-stream'}});
 });
 const server=createServer();await new Promise(r=>server.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+server.address().port;
 const ws=new WebSocket(base.replace('http:','ws:')+'/stream');ws.onmessage=e=>wire.push(JSON.parse(e.data));await new Promise((resolve,reject)=>{ws.onopen=resolve;ws.onerror=reject;});
 let pending;
 t.after(async()=>{mainTail.resolve();auditTail.resolve();await pending;ws.close();stopSpeechStreams();server.closeAllConnections();await new Promise(r=>server.close(r));});
 pending=nativeFetch(base+'/api/chat',{method:'POST',headers:{'Content-Type':'application/json','X-Claudio-Token':'qa-token'},body:JSON.stringify({message:'下午好啊'})}).then(r=>r.json());
 await Promise.race([prefixStarted.promise,pause(1500).then(()=>{throw Error('audit did not start during primary stream');})]);
 assert.ok(!wire.some(e=>['chat_delta','chat_speech'].includes(e.type)),'unknown tool rounds stay private');
 mainTail.resolve();await tailStarted.promise;
 for(let i=0;i<100&&!wire.some(e=>e.type==='chat_speech');i++)await pause(5);
 assert.equal(wire.find(e=>e.type==='chat_delta')?.payload.text,lead);
 assert.ok(wire.some(e=>e.type==='chat_speech'&&e.payload.text===lead));
 assert.ok(!wire.some(e=>e.type==='chat_message'&&e.payload.role==='dj'),'full reply waits for its audit');
 auditTail.resolve();const result=await pending;await pause(10);
 assert.equal(result.message.text,lead+tail);assert.equal(counts.main,1);assert.equal(counts.audit,2);
 assert.equal(wire.filter(e=>e.type==='chat_speech'&&e.payload.text===lead).length,1,'no repeated first sentence');
 assert.equal(counts.tts,2,'one first sentence and one remaining segment');
});
