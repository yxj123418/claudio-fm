// Memory extraction has its own tests; it must not pollute voice call counts.
import {mockIntentFetch} from './helpers/intent-fixture.js';
import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'claudio-stream-test-'));process.env.CLAUDIO_DATA_DIR=dir;process.env.CLAUDIO_ENV_PATH=path.join(dir,'.env');process.env.STATE_DB_PATH=path.join(dir,'state.json');
const {config}=await import('../server/config.js');const {state}=await import('../server/state.js');const {createServer}=await import('../server/index.js');const {partialSay,readChatStream}=await import('../server/llm-stream.js');const {createSpeechStream,stopSpeechStreams,streamStats}=await import('../server/tts-stream.js');const {assembleContextWindow,reloadContext}=await import('../server/context.js');const {SpeechQueue}=await import('../pwa/speech-queue.js');const {handleChatIntent}=await import('../server/router.js');const {streamHub}=await import('../server/ws.js');
const nativeFetch=globalThis.fetch;const wait=()=>new Promise(r=>setImmediate(r));
let server,base;
test.before(async()=>{config.weather.apiKey='';config.feishu.appId='';server=createServer({authToken:'test-token'});await new Promise(r=>server.listen(0,'127.0.0.1',r));base='http://127.0.0.1:'+server.address().port});
test.after(async()=>{stopSpeechStreams();server.closeAllConnections();await new Promise(r=>server.close(r))});
test.afterEach(()=>stopSpeechStreams());
const auth={'X-Claudio-Token':'test-token'};
const configure=()=>{Object.assign(config.fish,{apiKey:'fixture-only',apiBase:'https://tts.invalid',referenceId:''});Object.assign(config.deepseek,{channel:'official',apiKey:'fixture-only',apiBase:'https://llm.invalid',model:'deepseek-flash',timeoutMs:2000});state.updateOnboarding({status:'skipped'});state.updatePrefs({quietRadio:false})};

const {memoryLearning}=await import('../server/memory-learning.js');
test.beforeEach(t=>t.mock.method(memoryLearning,'enqueue',()=>false));
test('partial JSON say ignores nested fields and decodes split escapes/Unicode',()=>{
 const value=partialSay('{"meta":{"say":"wrong"},"say":"hello');assert.equal(value.text,'hello');assert.equal(value.done,false);
 assert.deepEqual(partialSay(JSON.stringify({say:'你好，"朋友"。'})),{text:'你好，"朋友"。',done:true});
 assert.equal(partialSay('{"other":{"say":"hidden"}}'),null);
 assert.equal(partialSay('{"say":"x\\uD83D').text,'x');
});

test('SSE handles byte-split UTF8, CRLF, multiline and DONE without waiting for socket close',async()=>{
 const bytes=new TextEncoder().encode('data: '+JSON.stringify({choices:[{delta:{content:'{"say":"你好。"}'}}]})+'\r\n\r\ndata: [DONE]\r\n\r\n');let cancelled=false;
 const response=new Response(new ReadableStream({start(c){for(const b of bytes)c.enqueue(new Uint8Array([b]))},cancel(){cancelled=true}}),{headers:{'content-type':'text/event-stream'}});let seen='';assert.equal(await readChatStream(response,raw=>seen=raw),'{"say":"你好。"}');assert.ok(cancelled);assert.equal(seen,'{"say":"你好。"}');
});
test('plain JSON gateways remain compatible with stream requested',async()=>{assert.equal(await readChatStream(Response.json({choices:[{message:{content:'{"say":"ok"}'}}]}),()=>{}),'{"say":"ok"}')});
test('context chat path reads memory only, even if weather and file IO would stall',async t=>{
 reloadContext();mockIntentFetch(t,()=>{throw Error('network on hot path')});t.mock.method(fs,'readFileSync',()=>{throw Error('disk on hot path')});const started=performance.now();const result=await assembleContextWindow({userInput:'hello'});assert.ok(result.systemPrompt);assert.ok(performance.now()-started<50);
});
test('TTS proxies first audio bytes before upstream end; fanout does not synthesize twice',async t=>{
 configure();let release,fetches=0,cached;const finish=new Promise(r=>release=r);
 mockIntentFetch(t,async()=>{fetches++;return new Response(new ReadableStream({async start(c){c.enqueue(Buffer.from('ID3-stream-first-chunk'));await finish;c.enqueue(Buffer.from('end'));c.close()}}),{headers:{'content-type':'audio/mpeg'}})});
 const url=createSpeechStream('first bytes test',{onCached:value=>cached=value});
 assert.equal((await nativeFetch(base+url)).status,403); // Same desktop authentication as every other API.
 const response=await nativeFetch(base+url,{headers:auth});assert.equal(response.headers.get('cache-control'),'no-store');const reader=response.body.getReader();assert.match(Buffer.from((await reader.read()).value).toString(),/ID3/);assert.equal(cached,undefined);
 const second=await nativeFetch(base+url,{headers:auth});const replay=second.arrayBuffer();release();while(!(await reader.read()).done){};await replay;await wait();assert.equal(fetches,1);assert.match(cached,/^\/tts\//);assert.ok(streamStats().buffered<64*1024*1024);
});
test('invalid audio and missing/expired capability fail safely, without successful playback',async t=>{
 configure();mockIntentFetch(t,async()=>new Response('{"error":"denied"}',{headers:{'content-type':'application/json'}}));const url=createSpeechStream('invalid audio test');assert.equal((await nativeFetch(base+url,{headers:auth})).status,502);assert.equal((await nativeFetch(base+'/api/tts/stream?id=missing',{headers:auth})).status,410);
});
test('superseded stream aborts instead of caching late audio',async t=>{
 configure();let valid=true,release;const finish=new Promise(r=>release=r);mockIntentFetch(t,async()=>new Response(new ReadableStream({async start(c){await finish;c.enqueue(Buffer.from('ID3-stale-stream-content'));c.close()}}),{headers:{'content-type':'audio/mpeg'}}));let cached=false;const url=createSpeechStream('stale audio',{valid:()=>valid,onCached:()=>cached=true});valid=false;release();assert.equal((await nativeFetch(base+url,{headers:auth})).status,502);assert.equal(cached,false);
});
test('sentence audio queue preserves order and ignores completion from an older clip',()=>{
 const played=[];const q=new SpeechQueue(item=>played.push(item.id));q.push({id:'first'});q.push({id:'tail'});q.push({id:'intro',segue:'switch_after_tts'});assert.deepEqual(played,['first']);q.finish('first');q.finish('first');assert.deepEqual(played,['first','tail']);q.finish('tail');assert.equal(q.active.id,'intro');q.clear();assert.equal(q.active,null);
});
test('unvalidated chat draft remains private until complete and audited',async t=>{
 configure();let release;const remaining=new Promise(r=>release=r),events=[];const raw=JSON.stringify({say:'我在这里陪你。一起慢慢聊。',intent:'chat_only',actions:[],play:[]});const split=raw.indexOf('intent');
 t.mock.method(streamHub,'broadcast',(type,payload)=>events.push({type,payload}));mockIntentFetch(t,async(url,init)=>{if(String(url).includes('chat/completions')){const request=JSON.parse(init.body);assert.equal(request.stream,true);assert.deepEqual(request.thinking,{type:'disabled'});return new Response(new ReadableStream({async start(c){c.enqueue(new TextEncoder().encode('data: '+JSON.stringify({choices:[{delta:{content:raw.slice(0,split)}}]})+'\n\n'));await remaining;c.enqueue(new TextEncoder().encode('data: '+JSON.stringify({choices:[{delta:{content:raw.slice(split)}}]})+'\n\ndata: [DONE]\n\n'));c.close()}}),{headers:{'content-type':'text/event-stream'}})}return new Response('ID3-fixture-speech-content',{headers:{'content-type':'audio/mpeg'}})});
 const result=handleChatIntent('今天想聊聊');await wait();await wait();assert.equal(events.some(e=>e.type==='chat_speech'),false);assert.equal(events.some(e=>e.type==='chat_delta'),false);assert.equal(events.some(e=>e.type==='chat_message'&&e.payload.role==='dj'),false);release();const completed=await result;assert.equal(completed.message.text,'我在这里陪你。一起慢慢聊。');assert.equal(events.filter(e=>e.type==='chat_speech').map(e=>e.payload.text).join(''),completed.message.text);assert.deepEqual(completed.speeches.map(s=>s.id),events.filter(e=>e.type==='chat_speech').map(e=>e.payload.id));
});
test('quiet chat renders text but performs no TTS requests',async t=>{
 configure();state.updatePrefs({quietRadio:true});let calls=0;t.mock.method(streamHub,'broadcast',()=>{});mockIntentFetch(t,async url=>{assert.ok(String(url).includes('chat/completions'));calls++;return Response.json({choices:[{message:{content:JSON.stringify({say:'安静陪着你。',intent:'chat_only',actions:[],play:[]})}}]})});const result=await handleChatIntent('今天想聊聊');assert.equal(result.message.text,'安静陪着你。');assert.equal(result.message.audioUrl,null);assert.equal(calls,1);
});

test('one audio subscriber disconnecting does not interrupt another or cause a second synthesis',async t=>{
 configure();let release,calls=0;const tail=new Promise(r=>release=r);mockIntentFetch(t,async()=>{calls++;return new Response(new ReadableStream({async start(c){c.enqueue(Buffer.from('ID3-first-shared-audio'));await tail;c.enqueue(Buffer.from('tail'));c.close()}}),{headers:{'content-type':'audio/mpeg'}})});
 const url=createSpeechStream('disconnect fixture'),controller=new AbortController();const first=await nativeFetch(base+url,{headers:auth,signal:controller.signal});await first.body.getReader().read();controller.abort();const second=await nativeFetch(base+url,{headers:auth});const reading=second.arrayBuffer();release();assert.ok((await reading).byteLength>16);assert.equal(calls,1);
});
test('partial JSON failure never launches music actions or marks a successful model response',async t=>{
 configure();t.mock.method(streamHub,'broadcast',()=>{});mockIntentFetch(t,async url=>String(url).includes('chat/completions')?new Response('data: '+JSON.stringify({choices:[{delta:{content:'{"say":"我在听你说。","actions":['}}]})+'\n\ndata: [DONE]\n\n',{headers:{'content-type':'text/event-stream'}}):new Response('ID3-test-audio-fragment',{headers:{'content-type':'audio/mpeg'}}));
 const result=await handleChatIntent('今天聊一聊');assert.equal(result.route,'agent_error');assert.ok(result.error);assert.equal(result.toolResults.length,0);
});

test('完成的短语音不应占满24个并发名额导致后续播报丢失',async t=>{
 configure();const errors=[];
 mockIntentFetch(t,async()=>new Response('ID3-many-short-speech-fixture',{headers:{'content-type':'audio/mpeg'}}));
 for(let i=0;i<28;i++){
  const url=createSpeechStream('many short replies '+i,{onError:error=>errors.push(error)});
  assert.ok(url,'第'+(i+1)+'条已返回文字，却未创建播报');
  const response=await nativeFetch(base+url,{headers:auth});assert.equal(response.status,200);await response.arrayBuffer();await wait();
 }
 assert.deepEqual(errors,[]);
});

test('首字节之前服务瞬时503只重试一次，同一播报地址恢复出声',async t=>{
 configure();let calls=0;const errors=[];
 mockIntentFetch(t,async()=>++calls===1?new Response('',{status:503}):new Response('ID3-retry-speech-fixture',{headers:{'content-type':'audio/mpeg'}}));
 const url=createSpeechStream('transient speech retry',{onError:error=>errors.push(error)});
 const response=await nativeFetch(base+url,{headers:auth});assert.equal(response.status,200);assert.match(Buffer.from(await response.arrayBuffer()).toString(),/^ID3/);assert.equal(calls,2);assert.deepEqual(errors,[]);
});

test('鉴权失败不盲目重试，也不缓存无效语音',async t=>{
 configure();let calls=0;const errors=[];
 mockIntentFetch(t,async()=>{calls++;return new Response('',{status:401})});
 const url=createSpeechStream('auth failure is terminal',{onError:error=>errors.push(error)});
 assert.equal((await nativeFetch(base+url,{headers:auth})).status,502);
 assert.equal(calls,1);assert.equal(errors.length,1);assert.match(errors[0],/401/);
});

test('临时失败重试期间用户取消，不能偷偷再合成或播报',async t=>{
 configure();let calls=0,valid=true;
 mockIntentFetch(t,async()=>{calls++;return new Response('',{status:503})});
 const url=createSpeechStream('cancel retry',{valid:()=>valid});await wait();valid=false;
 assert.equal((await nativeFetch(base+url,{headers:auth})).status,502);assert.equal(calls,1);
});

test('真正仍在生成的语音仍受24条并发限制',async t=>{
 configure();let release;const pending=new Promise(resolve=>release=resolve);
 mockIntentFetch(t,async()=>{await pending;return new Response('ID3-concurrency-limit-fixture',{headers:{'content-type':'audio/mpeg'}})});
 for(let i=0;i<24;i++)assert.ok(createSpeechStream('active-limit-'+i));
 const errors=[];assert.equal(createSpeechStream('active-limit-over',{onError:error=>errors.push(error)}),null);
 assert.equal(errors.length,1);release();await wait();await wait();
});
