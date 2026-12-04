import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
const root=fs.mkdtempSync(path.join(os.tmpdir(),'claudio-voice-recovery-'));
process.env.CLAUDIO_DATA_DIR=root;process.env.CLAUDIO_ENV_PATH=path.join(root,'missing.env');process.env.FISH_API_KEY='test-fixture-not-a-real-key';
const {config}=await import('../server/config.js');
const local=await import('../server/tts-local.js');
const {synthesizeSpeech,getTtsStatus}=await import('../server/tts.js');
const {createSpeechStream,serveSpeechStream,settleSpeechStreams,stopSpeechStreams}=await import('../server/tts-stream.js');
const originalFetch=globalThis.fetch;

test('remote header deadline aborts only a pending connection',async()=>{
 const keepalive=setTimeout(()=>{},500);
 try{await assert.rejects(local.fetchSpeechResponse('https://fixture.invalid',{}, {timeoutMs:10,fetchImpl:async(_,options)=>new Promise((resolve,reject)=>options.signal.addEventListener('abort',()=>reject(options.signal.reason),{once:true}))}),e=>e.name==='TimeoutError');}finally{clearTimeout(keepalive);}
 let signal;await local.fetchSpeechResponse('https://fixture.invalid',{}, {timeoutMs:10,fetchImpl:async(_,options)=>{signal=options.signal;return new Response('ready');}});
 await new Promise(resolve=>setTimeout(resolve,20));assert.equal(signal.aborted,false,'header deadline must not abort streaming body');
});

test('cancelled local speech never launches a helper process',async()=>{
 const controller=new AbortController();controller.abort();let launched=false;
 await assert.rejects(local.synthesizeLocalSpeech('cancelled',{signal:controller.signal,spawnImpl:()=>{launched=true;}}));assert.equal(launched,false);
});

test('real Windows voice, streamed fallback, explicit provider status and remote recovery',{skip:process.platform!=='win32'},async()=>{
 config.fish.localFallback=true;
 const wav=await local.synthesizeLocalSpeech('中文语音恢复验证。');assert.equal(wav.toString('ascii',0,4),'RIFF');assert.equal(wav.toString('ascii',8,12),'WAVE');assert.ok(wav.length>1000);
 const warnings=[],errors=[];let requests=0;
 globalThis.fetch=async()=>{requests++;throw new TypeError('network unavailable');};local.remoteSpeechSucceeded();
 const server=http.createServer((req,res)=>{
  const url=new URL(req.url,'http://localhost');
  if(url.pathname==='/api/tts/stream'){void serveSpeechStream(req,res,url.searchParams.get('id'));return;}
  if(/^\/tts\/[a-f0-9]{16}\.wav$/.test(url.pathname)){res.writeHead(200,{'Content-Type':'audio/wav'});fs.createReadStream(path.join(config.paths.ttsCacheDir,path.basename(url.pathname))).pipe(res);return;}
  res.writeHead(404);res.end();
 });await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 try{
  const text='测试流式链路的本机回退。';
  const url=createSpeechStream(text,{onWarning:w=>warnings.push(w),onError:e=>errors.push(e)});
  const response=await originalFetch('http://127.0.0.1:'+server.address().port+url);
  assert.equal(response.status,200);const bytes=Buffer.from(await response.arrayBuffer());assert.equal(bytes.toString('ascii',8,12),'WAVE');assert.ok(bytes.length>1000);
  await settleSpeechStreams();assert.equal(warnings.length,1);assert.deepEqual(errors,[]);assert.equal(getTtsStatus().provider,'windows');assert.ok(getTtsStatus().warning);assert.equal(requests,2,'one pre-byte retry only');
  const localUrl=await synthesizeSpeech('独立缓存验证。');assert.match(localUrl,/\.wav$/);const localHash=crypto.createHash('sha1').update('windows-local:独立缓存验证。').digest('hex').slice(0,16);assert.ok(localUrl.includes(localHash));assert.equal(requests,2,'cooldown avoids repeated failed connections');
  local.remoteSpeechSucceeded();globalThis.fetch=async()=>new Response(wav,{headers:{'content-type':'audio/wav'}});
  const remoteUrl=await synthesizeSpeech('恢复在线语音验证。');assert.ok(remoteUrl);assert.equal(getTtsStatus().provider,'fish');assert.equal(getTtsStatus().warning,'');assert.equal(getTtsStatus().error,'');
  globalThis.fetch=async()=>new Response('denied',{status:401});assert.equal(await synthesizeSpeech('鉴权失败不得假装在线成功。'),null);assert.match(getTtsStatus().error,/401/);assert.equal(getTtsStatus().provider,'fish');
 }finally{config.fish.localFallback=false;globalThis.fetch=originalFetch;stopSpeechStreams();await new Promise(resolve=>server.close(resolve));local.remoteSpeechSucceeded();}
});


test('online speech failure never replaces the configured voice unless explicitly enabled',async()=>{
 assert.equal(config.fish.localFallback,false);let calls=0;const errors=[];
 globalThis.fetch=async()=>{calls++;throw new TypeError('network failure');};
 try{
  assert.equal(await synthesizeSpeech('保留在线音色，不自动更换。'),null);
  assert.match(getTtsStatus().error,/Fish 在线语音直连失败/);
  createSpeechStream('在线流失败应明确报错。',{onError:e=>errors.push(e)});await settleSpeechStreams();assert.equal(errors.length,1);assert.equal(getTtsStatus().provider,'fish');assert.equal(getTtsStatus().localFallbackEnabled,false);
 }finally{globalThis.fetch=originalFetch;stopSpeechStreams();}
});
test('service connection tests bypass cache and prohibit local fallback even when opted in',async()=>{
 const wav=Buffer.alloc(48);wav.write('RIFF');wav.write('WAVE',8);let calls=0;
 globalThis.fetch=async()=>{calls++;return new Response(wav,{headers:{'content-type':'audio/wav'}});};
 try{
  const text='强制验证真实在线连接。';assert.ok(await synthesizeSpeech(text));assert.equal(calls,1);
  globalThis.fetch=async()=>{calls++;throw new TypeError('offline');};config.fish.localFallback=true;
  assert.equal(await synthesizeSpeech(text,{useCache:false,allowFallback:false}),null);assert.equal(calls,2);assert.match(getTtsStatus().error,/Fish/);
 }finally{config.fish.localFallback=false;globalThis.fetch=originalFetch;local.remoteSpeechSucceeded();}
});
