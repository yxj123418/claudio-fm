import {fallbackSpeech,canFallbackSpeech,fetchSpeechResponse,remoteSpeechReady,remoteSpeechSucceeded,speechProviderStatus,fetchSpeech} from './tts-local.js';
import {currentTrace,markElapsed} from './perf.js';
import {ttsCache} from './storage.js';
import {transcribeLocalSpeech} from './asr-local.js';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {config} from './config.js';
import {audioExtension,safeServiceError} from './audio-utils.js';
import {normalizeFishModel} from './fish-model.js';
export {normalizeFishModel} from './fish-model.js';
export {createSpeechStream,serveSpeechStream} from './tts-stream.js';
let lastError='';
export const getTtsStatus=()=>({configured:Boolean(config.fish.apiKey),...speechProviderStatus(),connectionMode:config.fish.proxyUrl?'proxy':'direct',localFallbackEnabled:config.fish.localFallback,error:lastError});
export async function synthesizeSpeech(text,{useCache=true,allowFallback=true}={}){
  const started=performance.now(),trace=currentTrace();
  lastError='';const clean=String(text||'').trim();if(!clean)return null;
  if(!config.fish.apiKey){lastError='尚未配置 Fish Audio 密钥';return null}
  const model=normalizeFishModel(config.fish.model);
  const hash=crypto.createHash('sha1').update(`${model}:${config.fish.referenceId}:${clean}`).digest('hex').slice(0,16);
  const cache=ttsCache();
  if(useCache)for(const ext of ['mp3','wav','ogg','flac','m4a']){
    const filename=`${hash}.${ext}`,file=path.join(config.paths.ttsCacheDir,filename);
    const cached=cache.read(filename);if(cached&&audioExtension(cached.subarray(0,64)))return `/tts/${filename}`;
  }
  try{
    if(allowFallback&&config.fish.localFallback&&!remoteSpeechReady())throw Object.assign(new Error('在线语音连接暂时不可用'),{code:'remote_cooldown'});
    const response=await fetchSpeechResponse(`${config.fish.apiBase}/v1/tts`,{method:'POST',headers:{Authorization:`Bearer ${config.fish.apiKey}`,'Content-Type':'application/json',model},body:JSON.stringify({text:clean,reference_id:config.fish.referenceId||undefined,format:'mp3'}),signal:AbortSignal.timeout(30000)});
    markElapsed('t_tts_headers',started,trace);
    if(!response.ok){await response.body?.cancel();throw new Error(`Fish Audio HTTP ${response.status}；请检查密钥、余额、音色权限和模型 ID`)}
    const bytes=Buffer.from(await response.arrayBuffer());const ext=audioExtension(bytes);markElapsed('t_tts_ttfb',started,trace);
    if(!ext||!/^audio\//i.test(response.headers.get('content-type')||'')||bytes.length>20*1024*1024)throw new Error('Fish Audio 没有返回有效音频');
    remoteSpeechSucceeded();const filename=`${hash}.${ext}`;cache.put(filename,bytes);markElapsed('t_tts_total',started,trace);return `/tts/${filename}`;
  }catch(error){
    if(allowFallback&&config.fish.localFallback&&canFallbackSpeech(error))try{const local=await fallbackSpeech(clean);const filename=crypto.createHash('sha1').update('windows-local:'+clean).digest('hex').slice(0,16)+'.wav';cache.put(filename,local.bytes);lastError='';return '/tts/'+filename;}catch(localError){error=new Error(safeServiceError(error,config.fish.apiKey)+'；'+safeServiceError(localError,config.fish.apiKey));}
    lastError=safeServiceError(error,config.fish.apiKey);console.warn('[tts]',lastError);return null;
  }
}
export async function transcribeSpeech(bytes,{preferLocal=process.platform==='win32'&&process.env.CLAUDIO_ASR_MODE!=='remote'}={}){
  if(!bytes.length||bytes.length>5*1024*1024||audioExtension(bytes)!=='wav')throw Object.assign(new Error('请上传不超过 5MB 的 WAV 录音'),{status:400});
  let localError='';
  if(preferLocal){try{return await transcribeLocalSpeech(bytes)}catch(error){localError=error.message}}
  if(!config.fish.apiKey)throw Object.assign(new Error(localError||'请配置 Fish Audio 密钥，或使用 Windows 中文本地识别'),{status:400});
  const form=new FormData();form.append('audio',new Blob([bytes],{type:'audio/wav'}),'recording.wav');form.append('language','zh');
  const response=await fetchSpeech(`${config.fish.apiBase}/v1/asr`,{method:'POST',headers:{Authorization:`Bearer ${config.fish.apiKey}`},body:form,signal:AbortSignal.timeout(30000)});
  if(!response.ok){await response.body?.cancel();throw Object.assign(new Error(response.status===402?'在线语音识别余额不足（402）；可使用 Windows 中文本地识别或文字输入':`语音识别失败（HTTP ${response.status}），请检查 Fish Audio 密钥与服务权限`),{status:502})}
  const data=await response.json();const text=String(data.text||'').trim();
  if(!text)throw Object.assign(new Error('没有识别到语音，请靠近麦克风再试'),{status:422});return text;
}
