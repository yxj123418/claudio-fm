import {fallbackSpeech,canFallbackSpeech,fetchSpeechResponse,remoteSpeechReady,remoteSpeechSucceeded} from './tts-local.js';
import crypto from 'node:crypto';
import fs from 'node:fs';
import {config} from './config.js';
import {ttsCache} from './storage.js';
import {audioExtension,safeServiceError} from './audio-utils.js';
import {normalizeFishModel} from './fish-model.js';
import {currentTrace,markElapsed} from './perf.js';

const jobs=new Map(),MAX_BYTES=20*1024*1024,MAX_BUFFERED=64*1024*1024;
let buffered=0;
const wake=job=>{for(const fn of job.waiters)fn();job.waiters.clear()};
function drop(job){if(!jobs.delete(job.id))return;clearTimeout(job.timer);job.controller.abort();buffered-=job.size;job.size=0;job.error||=new Error('语音流已过期，请重新播放');job.done=true;wake(job)}
const timer=setInterval(()=>{for(const job of jobs.values())if(Date.now()>job.expires)drop(job)},10000);timer.unref();
export function stopSpeechStreams(){for(const job of [...jobs.values()])drop(job)}
export async function settleSpeechStreams(){await Promise.all([...jobs.values()].map(job=>job.task))}
export function streamStats(){return {jobs:jobs.size,active:[...jobs.values()].filter(job=>!job.done).length,buffered}}
function releaseChunks(job){
  if(job.cachedUrl&&!job.readers&&job.size){buffered-=job.size;job.size=0;job.chunks=[]}
}

// Creates a bounded, expiring capability. Keys and text never appear in its URL.
export function createSpeechStream(text,{trace=currentTrace(),valid=()=>true,onCached=()=>{},onError=()=>{},onWarning=()=>{}}={}){
  const clean=String(text||'').trim().slice(0,2400);if(!clean||!config.fish.apiKey)return null;
  const primaryTrace=trace&&!trace.ttsStarted?trace:null;if(trace)trace.ttsStarted=true;
  const model=normalizeFishModel(config.fish.model),referenceId=config.fish.referenceId;
  const hash=crypto.createHash('sha1').update(model+':'+referenceId+':'+clean).digest('hex').slice(0,16),cache=ttsCache();
  for(const ext of ['mp3','wav','ogg','flac','m4a']){const name=hash+'.'+ext;try{const file=cache.file(name);if(fs.statSync(file).size>0){const fd=fs.openSync(file,'r'),prefix=Buffer.alloc(64);let length;try{length=fs.readSync(fd,prefix,0,64,0)}finally{fs.closeSync(fd)}if(!audioExtension(prefix.subarray(0,length)))continue;cache.pin(name);primaryTrace?.mark('t_tts_ttfb',0);primaryTrace?.mark('t_tts_total',0);return '/tts/'+name}}catch{}}
  for(const job of [...jobs.values()])if(Date.now()>job.expires)drop(job);
  // Completed clips are replay capabilities, not concurrent synthesis jobs.
  while(jobs.size>=128){const old=[...jobs.values()].find(job=>job.done&&!job.readers);if(!old)break;drop(old)}
  if([...jobs.values()].filter(job=>!job.done).length>=24||jobs.size>=128||buffered>=MAX_BUFFERED){onError('语音任务繁忙，请稍后重试');return null}
  const job={id:crypto.randomBytes(24).toString('hex'),controller:new AbortController(),chunks:[],size:0,waiters:new Set(),done:false,error:null,mime:'audio/mpeg',expires:Date.now()+120000,trace,readers:0,cachedUrl:null};
  jobs.set(job.id,job);const started=performance.now();job.timer=setTimeout(()=>job.controller.abort(),30000);job.timer.unref();
  // Shared service transport reuses its direct/proxy pool; never create a per-request agent.
  job.task=(async()=>{
    for(let attempt=0;attempt<2;attempt++){
    let reader;
    try{
      if(!valid()||job.controller.signal.aborted)throw new Error('语音请求已被新操作取消');
      if(config.fish.localFallback&&!remoteSpeechReady())throw Object.assign(new Error('在线语音连接暂时不可用'),{code:'remote_cooldown'});
      const response=await fetchSpeechResponse(config.fish.apiBase+'/v1/tts',{method:'POST',headers:{Authorization:'Bearer '+config.fish.apiKey,'Content-Type':'application/json',model},body:JSON.stringify({text:clean,reference_id:referenceId||undefined,format:'mp3',latency:'low',chunk_length:100}),signal:job.controller.signal});
      markElapsed('t_tts_headers',started,primaryTrace);
      if(!response.ok){await response.body?.cancel();throw Object.assign(new Error('Fish Audio HTTP '+response.status+'；请检查密钥、余额和音色权限'),{retryable:response.status===429||response.status>=500})}
      if(!/^audio\//i.test(response.headers.get('content-type')||'')||!response.body){await response.body?.cancel();throw new Error('Fish Audio 没有返回有效音频')}
      job.mime=response.headers.get('content-type');reader=response.body.getReader();let prefix=Buffer.alloc(0),verified=false;
      while(true){const row=await reader.read();if(row.done)break;if(!valid())throw new Error('语音请求已被新操作取消');const chunk=Buffer.from(row.value);if(!chunk.length)continue;
        markElapsed('t_tts_ttfb',started,primaryTrace);
        if(job.size+prefix.length+chunk.length>MAX_BYTES||buffered+chunk.length>MAX_BUFFERED)throw new Error('语音数据超出缓存上限');
        if(!verified){prefix=Buffer.concat([prefix,chunk]);if(prefix.length<16)continue;if(!audioExtension(prefix))throw new Error('语音格式无效');verified=true;job.chunks.push(prefix);job.size+=prefix.length;buffered+=prefix.length;prefix=Buffer.alloc(0)}else{job.chunks.push(chunk);job.size+=chunk.length;buffered+=chunk.length}
        wake(job);
      }
      if(!verified)throw new Error('语音内容为空或不完整');
      remoteSpeechSucceeded();job.done=true;wake(job);
      // Playback already has bytes. Cache persistence runs on the next event-loop turn.
      await new Promise(resolve=>setImmediate(resolve));
      if(valid()&&jobs.has(job.id))try{const bytes=Buffer.concat(job.chunks,job.size),name=hash+'.'+audioExtension(bytes);cache.put(name,bytes);job.cachedUrl='/tts/'+name;onCached(job.cachedUrl);releaseChunks(job)}catch(error){console.warn('[tts-cache]',safeServiceError(error))}
      markElapsed('t_tts_total',started,primaryTrace);trace?.log();break;
     }catch(error){
      if(attempt===0&&!job.size&&!job.controller.signal.aborted&&valid()&&(error.retryable||error instanceof TypeError)){
        console.warn('[tts-stream] 首字节前临时失败，重试一次'+(trace?' trace='+trace.id:''));
        await new Promise(resolve=>setTimeout(resolve,250));continue;
      }
      if(!job.size&&!job.controller.signal.aborted&&valid()&&config.fish.localFallback&&canFallbackSpeech(error))try{
        const local=await fallbackSpeech(clean,{signal:job.controller.signal});
        if(!valid()||job.controller.signal.aborted)throw new Error('语音已取消');
        if(local.bytes.length>MAX_BYTES||buffered+local.bytes.length>MAX_BUFFERED)throw new Error('语音数据超出缓存上限');
        job.mime='audio/wav';job.chunks=[local.bytes];job.size=local.bytes.length;buffered+=job.size;job.done=true;wake(job);
        const name=crypto.createHash('sha1').update('windows-local:'+clean).digest('hex').slice(0,16)+'.wav';cache.put(name,local.bytes);job.cachedUrl='/tts/'+name;onCached(job.cachedUrl);releaseChunks(job);
        if(local.notify)onWarning(local.warning);markElapsed('t_tts_total',started,trace);break;
      }catch(localError){error=new Error(safeServiceError(error,config.fish.apiKey)+'；'+safeServiceError(localError,config.fish.apiKey));}
      job.error=new Error(safeServiceError(error,config.fish.apiKey));job.done=true;wake(job);onError(job.error.message);markElapsed('t_tts_total',started,trace);trace?.log();break}
    finally{await reader?.cancel().catch(()=>{});reader?.releaseLock()}
    }
    clearTimeout(job.timer);
  })();
  return '/api/tts/stream?id='+job.id;
}

function waitFor(job){let notify;const promise=new Promise(resolve=>{notify=resolve;job.waiters.add(resolve)});return {promise,cancel:()=>job.waiters.delete(notify)}}
export async function serveSpeechStream(req,res,id){
  const job=jobs.get(id);if(!job||Date.now()>job.expires){res.writeHead(410,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify({error:'语音流已过期，请从历史消息重播'}));return}
  if(job.cachedUrl){
    const name=job.cachedUrl.slice('/tts/'.length);
    if(fs.existsSync(ttsCache().file(name))){ttsCache().pin(name);res.writeHead(307,{'Location':job.cachedUrl,'Cache-Control':'no-store'});res.end();return}
    res.writeHead(410,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify({error:'语音缓存已过期'}));return;
  }
  job.readers++;
  let index=0,closed=false,pending;const onClose=()=>{closed=true;wake(job)};res.once('close',onClose);
  try{
    while(!closed){
      while(index<job.chunks.length&&!closed){
        if(!res.headersSent){job.trace?.mark('t_audio_available',performance.now()-job.trace.start);job.trace?.log();res.writeHead(200,{'Content-Type':job.mime,'Cache-Control':'no-store','X-Accel-Buffering':'no','Accept-Ranges':'none'});}
        if(!res.write(job.chunks[index++]))await new Promise(resolve=>{const done=()=>{res.off('drain',done);res.off('close',done);resolve()};res.once('drain',done);res.once('close',done)});
      }
      if(closed||job.done)break;pending=waitFor(job);await pending.promise;pending.cancel();pending=null;
    }
    if(!closed){if(job.error){if(!res.headersSent){res.writeHead(502,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify({error:job.error.message}))}else res.destroy(job.error)}else res.end()}
  }finally{pending?.cancel();res.off('close',onClose);job.readers--;releaseChunks(job)}
}
