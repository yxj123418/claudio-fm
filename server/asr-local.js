import crypto from 'node:crypto';
import {storage} from './storage.js';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
const execute=promisify(execFile);
export async function transcribeLocalSpeech(bytes){
  if(process.platform!=='win32')throw new Error('当前系统不支持 Windows 本地语音识别');
  const name=crypto.randomBytes(16).toString('hex')+'.wav';
  const file=storage.voice.put(name,bytes);
  try{

    const script=await fs.readFile(new URL('./asr-windows.ps1',import.meta.url),'utf8');
    const powershell=path.join(process.env.SystemRoot||'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe');
    const {stdout}=await execute(powershell,['-NoLogo','-NoProfile','-NonInteractive','-Command',script],{env:{...process.env,CLAUDIO_SPEECH_INPUT:file},windowsHide:true,timeout:45000,maxBuffer:1024*1024});
    const result=JSON.parse(stdout.trim().replace(/^\uFEFF/,''));
    if(!result.ok||!result.text)throw new Error(result.error||'本地语音识别失败');
    return result.text;
  }finally{
    // 应用生成的临时录音生命周期；不触碰用户音频或音乐目录。
    storage.voice.pins.delete(name);
    const snapshot=storage.voice.list().find(item=>item.name===name);if(snapshot)try{storage.voice.remove(snapshot)}catch{/* retry only through managed cache policy */}
  }
}
