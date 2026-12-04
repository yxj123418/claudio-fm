import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'claudio-react-http-'));process.env.CLAUDIO_DATA_DIR=dir;process.env.CLAUDIO_ENV_PATH=path.join(dir,'empty.env');process.env.STATE_DB_PATH=path.join(dir,'state.json');
const {state,StateStore}=await import('../server/state.js');const {createServer}=await import('../server/index.js');const {config}=await import('../server/config.js');const {ncmClient}=await import('../server/ncm-service.js');const {memoryLearning}=await import('../server/memory-learning.js');const {stopSpeechStreams}=await import('../server/tts-stream.js');
const nativeFetch=globalThis.fetch;
const sse=message=>new Response('data: '+JSON.stringify({choices:[{delta:message}]})+'\n\ndata: [DONE]\n\n',{headers:{'Content-Type':'text/event-stream'}});
const call=(id,name,args)=>({content:null,tool_calls:[{id,type:'function',function:{name,arguments:JSON.stringify(args)}}]});
const response=(say,requires=[])=>({content:JSON.stringify({requires,say})});
const song=id=>({id,name:'HTTP Recording '+id,ar:[{name:'HTTP Artist '+id}],dt:180000,al:{name:'QA Album'}});
const track=id=>({id:'ncm:'+id,title:'HTTP Recording '+id,artist:'HTTP Artist '+id,source:'ncm',url:'/api/music/stream/ncm/'+id});
async function rig(t,{mode='play',streamFinal=null}={}){
 state.data=new StateStore(path.join(dir,Math.random()+'.json')).data;state.updateOnboarding({status:'skipped'});state.updatePrefs({autoDj:false,quietRadio:true});state.setNowPlaying(track(90));state.setQueue([track(91)]);
 Object.assign(config.deepseek,{channel:'custom',apiBase:'http://qa.invalid/v1',apiKey:'fixture',model:'qa'});config.fish.apiKey='';t.mock.method(memoryLearning,'enqueue',()=>false);
 const wire=[],requests=[],catalog=[];let lookedUp=false;
 t.mock.method(ncmClient,'request',async(name,p={})=>{catalog.push({name,type:p.type});if(['cloudsearch','search'].includes(name)){lookedUp=true;if(mode==='offline')throw Object.assign(Error('offline'),{code:'unavailable'});return {result:{songs:[song(1),song(2)]}};}if(name==='song_url_v1')return {data:[{url:'https://m1.music.126.net/qa.mp3',code:200}]};return {};});
 t.mock.method(globalThis,'fetch',async(url,options)=>{
  if(!String(url).includes('qa.invalid'))return new Response('ID3-testing-audio',{headers:{'Content-Type':'audio/mpeg'}});
  const p=JSON.parse(options.body);requests.push(p);if(!p.tools)return sse({content:'{"requiresAction":false}'});
  const messages=p.messages.filter(m=>m.role==='tool');
  if(!messages.length){assert.equal(lookedUp,false);return sse(call('search',mode==='lyrics'?'netease_search_lyrics':'netease_search_tracks',mode==='lyrics'?{lyricsQuery:'fragment'}:{query:'theme'}));}
  const last=JSON.parse(messages.at(-1).content);
  if(messages.length===1){assert.equal(wire.some(e=>e.type==='chat_speech'),false);if(!last.ok)return sse(response('音乐服务连接失败，当前音乐保持不变。'));const rows=Array.isArray(last.data)?last.data:last.data.tracks;return sse(call('effect',mode==='explore'||mode==='lyrics'?'stage_candidates':'playback_replace_and_play',{tracks:rows.map(({id})=>({id})),reason:'verified',...(mode==='explore'||mode==='lyrics'?{label:'theme'}:{})}));}
  if(streamFinal)return streamFinal();
  return sse(response('已核实本轮音乐结果。',mode==='explore'||mode==='lyrics'?['stage']:['playback']));
 });
 const server=createServer();await new Promise(r=>server.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+server.address().port;
 const ws=new WebSocket(base.replace('http:','ws:')+'/stream');ws.onmessage=e=>wire.push(JSON.parse(e.data));await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('WS timeout')),2000);ws.onopen=()=>{clearTimeout(timer);resolve();};ws.onerror=()=>{clearTimeout(timer);reject(Error('WS failed'));};});
 t.after(async()=>{ws.close();stopSpeechStreams();server.closeAllConnections();await new Promise(r=>server.close(r));});
 const chat=async text=>{const r=await nativeFetch(base+'/api/chat',{method:'POST',headers:{'Content-Type':'application/json','X-Claudio-Token':'qa-token'},body:JSON.stringify({message:text})});assert.equal(r.status,200);return r.json();};return {chat,requests,wire,catalog,base};
}
for(const mode of ['play','explore','lyrics','offline'])test('real HTTP/WS native tools: '+mode,async t=>{
 const r=await rig(t,{mode});const result=await r.chat('arbitrary natural-language request');await new Promise(r=>setTimeout(r,20));
 assert.ok(r.requests.filter(p=>p.tools).every(p=>p.tools.some(x=>x.function.name==='manage_queue')));assert.ok(!r.requests.some(p=>p.messages[0].content.includes('你是意图分类器')));
 if(mode==='play'){assert.equal(state.getNowPlaying().id,'ncm:1');assert.ok(r.wire.some(e=>e.type==='queue_replace'));assert.ok(r.wire.some(e=>e.type==='play_now'));assert.ok(r.wire.some(e=>e.type==='queue_updated'));}
 else assert.equal(state.getNowPlaying().id,'ncm:90');
 if(['explore','lyrics'].includes(mode)){assert.equal(state.getPendingCandidates().tracks.length,2);assert.equal(state.getQueue()[0].id,'ncm:91');const before=r.requests.length;await r.chat('确认播放');assert.equal(r.requests.length,before);assert.equal(state.getQueue()[0].id,'ncm:1');}
 if(mode==='lyrics')assert.ok(r.catalog.some(c=>c.type===1006));
 if(mode==='offline'){assert.match(result.message.text,/连接失败/);assert.ok(result.toolResults.some(x=>!x.ok));}
});

test('final speech streams after execution and before the final response ends',async t=>{
 let release;const tail=new Promise(r=>release=r);t.after(()=>release());
 const r=await rig(t,{streamFinal:()=>new Response(new ReadableStream({async start(c){
  const first=JSON.stringify({requires:['playback'],say:'音乐已经切换。继续听。'});const at=first.indexOf('继续');
  c.enqueue(Buffer.from('data: '+JSON.stringify({choices:[{delta:{content:first.slice(0,at)}}]})+'\n\n'));await tail;c.enqueue(Buffer.from('data: '+JSON.stringify({choices:[{delta:{content:first.slice(at)}}]})+'\n\ndata: [DONE]\n\n'));c.close();
 }}),{headers:{'Content-Type':'text/event-stream'}})});
 state.updatePrefs({quietRadio:false});Object.assign(config.fish,{apiKey:'fixture',referenceId:'fixture',apiBase:'http://speech.invalid'});
 const pending=r.chat('playback request');
 try{for(let i=0;i<100&&!r.wire.some(e=>e.type==='chat_speech');i++)await new Promise(r=>setTimeout(r,10));
  assert.ok(r.wire.some(e=>e.type==='chat_speech'));assert.equal(state.getNowPlaying().id,'ncm:1');assert.ok(!r.wire.some(e=>e.type==='chat_message'&&e.payload.role==='dj'));
 }finally{release();}const result=await pending;assert.equal(result.message.text,'音乐已经切换。继续听。');
});
