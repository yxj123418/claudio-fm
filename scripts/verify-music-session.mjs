import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
// Read only the requested account credential; all runtime state, history and
// test output live in an isolated directory. Never print or persist the cookie.
const output=fs.mkdtempSync(path.join(os.tmpdir(),'claudio-session-live-'));
const saved=process.argv.includes('--saved-session');
let cookie=process.env.NCM_COOKIE||'';
if(saved){const file=path.join(process.env.APPDATA,'claudio','radio','.env');const content=fs.readFileSync(file,'utf8');cookie=(content.match(/^NCM_COOKIE=(.*)$/m)?.[1]||'').trim().replace(/^['"]|['"]$/g,'');}
Object.assign(process.env,{CLAUDIO_DATA_DIR:output,CLAUDIO_ENV_PATH:path.join(output,'.env'),STATE_DB_PATH:path.join(output,'state.json'),MUSIC_SOURCE_VERSION:'2',MUSIC_PROVIDER:'netease',NCM_COOKIE:cookie,DEEPSEEK_API_KEY:'',DEEPSEEK_OFFICIAL_API_KEY:'',DEEPSEEK_CUSTOM_API_KEY:'',FISH_API_KEY:'',OPENWEATHER_API_KEY:'',FEISHU_APP_ID:''});
const {createServer}=await import('../server/index.js');
const {config}=await import('../server/config.js');config.deepseek.apiKey='';config.fish.apiKey='';
const server=createServer();await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const base='http://127.0.0.1:'+server.address().port;
const report={savedCredential:saved,account:null,tracks:[],ok:false};
try{
 const status=await (await fetch(base+'/api/music/status')).json();report.account={status:status.status,loggedIn:status.loggedIn};
 // The two follow-ups must select new recordings rather than cycling the first.
 for(const message of ['睡觉时候不应该放点催眠的吗','换一首安静的','再推荐点没听过的音乐并播放']){
  const response=await fetch(base+'/api/chat',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({message})});const result=await response.json();
  assert.ok(response.ok,result.error);const track=result.nowPlaying;assert.ok(track?.id,result.message?.text||'未取得歌曲');
  assert.ok(!report.tracks.some(t=>t.id===track.id),'推荐重复了已播放歌曲');
  const audio=await fetch(base+track.url,{headers:{Range:'bytes=0-4095'},signal:AbortSignal.timeout(20000)});assert.ok(audio.ok,'音频 HTTP '+audio.status);assert.match(audio.headers.get('content-type'),/^audio\//);
  const bytes=Buffer.from(await audio.arrayBuffer());assert.ok(bytes.length>100);
  report.tracks.push({request:message,id:track.id,title:track.title,artist:track.artist,status:audio.status,bytes:bytes.length});
 }
 report.ok=true;
}finally{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));fs.writeFileSync(path.join(output,'report.json'),JSON.stringify(report,null,2));console.log(JSON.stringify({...report,output},null,2));}
