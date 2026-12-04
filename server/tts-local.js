import {createSpeechTransport} from './speech-transport.js';
import {config} from './config.js';
import {spawn} from 'node:child_process';
import path from 'node:path';
import {audioExtension} from './audio-utils.js';
let unavailableUntil=0,provider='fish',warning='';
let pending=Promise.resolve();
const transport=createSpeechTransport({getSettings:()=>config.fish});
export const fetchSpeech=(...args)=>transport.fetch(...args);
export function speechProviderStatus(){return {provider,warning};}
export function canFallbackSpeech(error){return process.platform==='win32'&&(error?.code==='remote_cooldown'||['TypeError','TimeoutError','NetworkError'].includes(error?.name));}
export function remoteSpeechReady(){return Date.now()>=unavailableUntil;}
export function remoteSpeechSucceeded(){unavailableUntil=0;provider='fish';warning='';}
export async function fetchSpeechResponse(url,options,{timeoutMs=20000,fetchImpl=fetchSpeech}={}){
 const controller=new AbortController();
 const timer=setTimeout(()=>controller.abort(new DOMException('在线语音连接超时','TimeoutError')),timeoutMs);timer.unref?.();
 const signal=options.signal?AbortSignal.any([options.signal,controller.signal]):controller.signal;
 try{return await fetchImpl(url,{...options,signal});}finally{clearTimeout(timer);}
}
const script=String.raw`
$ErrorActionPreference='Stop'
[Console]::InputEncoding=[Text.Encoding]::UTF8
Add-Type -AssemblyName System.Speech
$inputData=[Console]::In.ReadToEnd()|ConvertFrom-Json
$s=New-Object System.Speech.Synthesis.SpeechSynthesizer
$stream=New-Object IO.MemoryStream
try{
 $voice=$s.GetInstalledVoices()|Where-Object {$_.Enabled -and $_.VoiceInfo.Culture.TwoLetterISOLanguageName -eq 'zh'}|Select-Object -First 1
 if(-not $voice){throw '未安装本机中文语音'}
 $s.SelectVoice($voice.VoiceInfo.Name)
 $s.SetOutputToWaveStream($stream)
 $s.Speak([string]$inputData.text)
 [Console]::Out.Write([Convert]::ToBase64String($stream.ToArray()))
}finally{$s.Dispose();$stream.Dispose()}
`;
function render(text,{signal,spawnImpl=spawn}={}){
 if(process.platform!=='win32')return Promise.reject(new Error('本机中文朗读仅支持Windows'));
 if(signal?.aborted)return Promise.reject(signal.reason||new Error('语音已取消'));
 return new Promise((resolve,reject)=>{
  const exe=path.join(process.env.SystemRoot||'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe');
  const timeout=AbortSignal.timeout(20000);const combined=signal?AbortSignal.any([signal,timeout]):timeout;
  const child=spawnImpl(exe,['-NoProfile','-NonInteractive','-EncodedCommand',Buffer.from(script,'utf16le').toString('base64')],{windowsHide:true,stdio:['pipe','pipe','pipe'],signal:combined});
  const out=[];let size=0,err='';
  child.stdout.on('data',chunk=>{size+=chunk.length;if(size<=28*1024*1024)out.push(chunk);});
  child.stderr.on('data',chunk=>{if(err.length<512)err+=chunk.toString('utf8').slice(0,512-err.length);});
  child.once('error',reject);
  child.once('close',code=>{if(code!==0)return reject(new Error('本机中文朗读失败'+(combined.aborted?'或已取消':'')));if(size>28*1024*1024)return reject(new Error('本机语音过大'));const bytes=Buffer.from(Buffer.concat(out).toString('ascii').trim(),'base64');if(audioExtension(bytes)!=='wav')return reject(new Error('本机语音格式无效'));resolve(bytes);});
  child.stdin.on('error',()=>{});child.stdin.end(Buffer.from(JSON.stringify({text:String(text).slice(0,4000)}),'utf8'));
 });
}
export function synthesizeLocalSpeech(text,options={}){
 const task=pending.then(()=>render(text,options));pending=task.catch(()=>{});return task;
}
export async function fallbackSpeech(text,options={}){
 const bytes=await synthesizeLocalSpeech(text,options);const notify=provider!=='windows';
 if(provider!=='windows'||Date.now()>=unavailableUntil)unavailableUntil=Date.now()+30000;provider='windows';warning='在线语音暂时无法连接，已切换本机中文朗读；原密钥和音色设置未改动。';
 return {bytes,notify,warning};
}
