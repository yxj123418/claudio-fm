import assert from 'node:assert/strict';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
const output=fs.mkdtempSync(path.join(os.tmpdir(),'claudio-bundled-live-'));
process.env.CLAUDIO_DATA_DIR=output;process.env.CLAUDIO_ENV_PATH=path.join(output,'.env');process.env.STATE_DB_PATH=path.join(output,'state.json');process.env.MUSIC_SOURCE_VERSION='2';process.env.MUSIC_PROVIDER='netease';
for(const key of ['DEEPSEEK_API_KEY','DEEPSEEK_OFFICIAL_API_KEY','DEEPSEEK_CUSTOM_API_KEY','FISH_API_KEY','NCM_COOKIE'])process.env[key]='';
const {searchTracks}=await import('../server/adapters/ncm.js');const {createServer}=await import('../server/index.js');
const server=createServer();await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const reports=[];
try{
 let playable;
 for(const query of ['夜的钢琴曲','起风了','轻音乐']){const start=Date.now();const tracks=await searchTracks(query,1);reports.push({query,elapsedMs:Date.now()-start,tracks});if(tracks.length){playable=tracks[0];break}}
 assert.ok(playable,'内置网易云未取得可播放的完整音轨');
 const response=await fetch(`http://127.0.0.1:${server.address().port}`+playable.url,{headers:{Range:'bytes=0-4095'},signal:AbortSignal.timeout(20000)});
 assert.ok(response.ok,'音频代理读取失败');assert.match(response.headers.get('content-type'),/^audio\//);const bytes=Buffer.from(await response.arrayBuffer());assert.ok(bytes.length>100);
 const report={ok:true,provider:'bundled-netease',title:playable.title,artist:playable.artist,status:response.status,bytes:bytes.length,reports};fs.writeFileSync(path.join(output,'report.json'),JSON.stringify(report,null,2));console.log(JSON.stringify({...report,output},null,2));
}finally{server.closeAllConnections();await new Promise(resolve=>server.close(resolve))}
