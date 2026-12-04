import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';import path from 'node:path';import os from 'node:os';
process.env.CLAUDIO_DATA_DIR=fs.mkdtempSync(path.join(os.tmpdir(),'claudio-initial-playlist-'));
process.env.CLAUDIO_ENV_PATH=path.join(process.env.CLAUDIO_DATA_DIR,'.env');
const {StateStore}=await import('../server/state.js');
const {OnboardingService,saveInitialPlaylist}=await import('../server/onboarding.js');
const {validateInitialPlaylist,resolveInitialPlaylist,recommendInitialPlaylist}=await import('../server/onboarding-playlist.js');
const {resolveInitialTrack}=await import('../server/adapters/ncm.js');
const tracks=Array.from({length:4},(_,i)=>({artist:'测试歌手',title:'测试曲目'+i,reason:'轻柔的旋律适合夜间放松'}));
const suggestion=()=>({playlist_title:'深夜慢下来',playlist_reason:'按你的习惯，留些安静空间',closing_say:'小林，档案存好了。',tracks});
const profile=()=>({profile:{nickname:'小林',routines:['深夜听歌'],hobbies:['摄影'],favorite_artists:['测试歌手'],favorite_genres:['民谣'],dislikes:['重金属'],companion_style:'克制',summary:'摄影爱好者'},files:{profile_md:'# 用户档案\n小林',taste_md:'# 音乐审美与偏好\n不听重金属',routines_md:'# 日常作息与听歌场景\n晚上',mood_rules_md:'# 情绪与陪伴规则\n克制'}});
function setup(overrides={}) {
  const dir=fs.mkdtempSync(path.join(process.env.CLAUDIO_DATA_DIR,'case-')),store=new StateStore(path.join(dir,'state.json')),events=[],requests=[];
  const userDir=path.join(dir,'user');fs.mkdirSync(userDir);fs.writeFileSync(path.join(userDir,'taste.md'),'original taste');fs.writeFileSync(path.join(userDir,'playlists.json'),JSON.stringify({other:'keep',collections:[{id:'old',tracks:[]}]}));
  const capturePlayback=()=>{const revision=store.getPlaybackRevision();return ()=>store.getPlaybackRevision()===revision};
  const service=new OnboardingService({store,userDir,broadcast:(type,payload)=>events.push({type,payload}),canStart:()=>true,hasApiKey:()=>true,ttsStatus:()=>({configured:true}),synthesize:async()=>'/tts/mock.wav',instructions:()=>({persona:'电台',userPersona:'克制'}),clock:()=>new Date('2026-11-28T02:15:00Z'),
    environment:async()=>({weather:{status:'unconfigured'}}),capturePlayback,
    playPlaylist:(rows,valid)=>{if(!rows.length||!valid())return null;store.setQueue(rows.slice(1));store.setNowPlaying(rows[0]);return {valid:capturePlayback()}},
    resolvePlaylist:items=>resolveInitialPlaylist(items,{resolve:async item=>({track:{...item,id:item.title,source:'ncm',url:'/music/test.wav'}})}),
    requestJson:async request=>{requests.push(request);if(request.systemPrompt.includes('建档整理'))return profile();if(request.systemPrompt.includes('首份时区定制'))return suggestion();return {say:'你好，怎么称呼你？',done:true,skip:false,missing_fields:[]}},...overrides});
  return {service,store,events,requests,userDir};
}
const begin=async service=>{service.start({timezone:'America/Los_Angeles',utcOffsetMinutes:480});await service.settled();};
test('时区进入问候、档案、推荐prompt；歌单备份保留旧 collections 并自动开播首曲',async()=>{
 const {service,store,events,requests,userDir}=setup();await begin(service);await service.handleTurn('叫我小林，深夜听民谣，不听重金属');
 assert.equal(store.getOnboarding().status,'completed');assert.equal(store.getOnboarding().playlistStatus,'ready');assert.equal(store.getNowPlaying().title,tracks[0].title);assert.deepEqual(store.getQueue().map(t=>t.title),tracks.slice(1).map(t=>t.title));
 const saved=JSON.parse(fs.readFileSync(path.join(userDir,'profile.json')));assert.equal(saved.profile.timezone,'America/Los_Angeles');
 const document=JSON.parse(fs.readFileSync(path.join(userDir,'playlists.json')));assert.equal(document.other,'keep');assert.equal(document.collections[0].id,'old');assert.equal(document.collections[1].dayPeriod,'傍晚');assert.equal(document.collections[1].timezone,'America/Los_Angeles');
 assert.ok(fs.readdirSync(path.join(userDir,'.backup')).some(dir=>JSON.parse(fs.readFileSync(path.join(userDir,'.backup',dir,'playlists.json'))).collections.length===1));
 assert.ok(requests[0].systemPrompt.includes('2026-11-27 18:15'));for(const request of requests.filter(r=>!r.systemPrompt.includes('建档采集')))assert.equal(JSON.parse(request.userPrompt).timeContext.timezone,'America/Los_Angeles');
 const message=events.find(e=>e.type==='onboarding_message'&&e.payload.phase==='completed');assert.equal(message.payload.playlist.tracks.length,4);assert.match(message.payload.text,/小林.*测试歌手.*测试曲目0/);
 const id=store.getOnboarding().sessionId;assert.equal(service.start().onboardingTriggered,false);assert.equal(store.getOnboarding().sessionId,id);assert.equal(new StateStore(store.filePath).getOnboarding().playlistStatus,'ready');
});
test('并发解析按原顺序过滤失败项，首曲报幕对应实际成功第二首',async()=>{
 const resolvePlaylist=items=>resolveInitialPlaylist(items,{resolve:async item=>{await new Promise(r=>setTimeout(r,item.title.endsWith('1')?10:1));return {track:item.title.endsWith('0')?null:{...item,id:item.title,url:'/music/ok.wav',source:'ncm'}}}});
 const {service,store,events}=setup({resolvePlaylist});await begin(service);await service.handleTurn('先这样');
 assert.equal(store.getNowPlaying().title,'测试曲目1');assert.deepEqual(store.getQueue().map(t=>t.title),['测试曲目2','测试曲目3']);
 const message=events.find(e=>e.payload.phase==='completed');assert.match(message.payload.text,/测试曲目1/);assert.doesNotMatch(message.payload.text,/测试曲目0/);assert.equal(message.payload.playlist.unavailable.length,1);
});
test('全部音源失败仍保存档案与空歌单，不清除当前播放和队列',async()=>{
 const {service,store,events,userDir}=setup({resolvePlaylist:items=>resolveInitialPlaylist(items,{resolve:async()=>({track:null})})});store.setNowPlaying({id:'existing'});store.setQueue([{id:'keep'}]);await begin(service);await service.handleTurn('先这样');
 assert.equal(service.status().status,'completed');assert.equal(store.getOnboarding().playlistStatus,'unavailable');assert.equal(store.getNowPlaying().id,'existing');assert.equal(store.getQueue()[0].id,'keep');assert.ok(fs.existsSync(path.join(userDir,'profile.json')));assert.match(events.find(e=>e.payload.phase==='completed').payload.text,/没取得可播放音轨/);
});
test('force 或 skip 使在途推荐作废，不能覆盖新会话歌单与队列',async()=>{
 for(const action of ['force','skip']) {
  let release;const {service,store,userDir}=setup({resolvePlaylist:()=>new Promise(r=>{release=r})});await begin(service);const pending=service.handleTurn('先这样');while(!release)await new Promise(r=>setImmediate(r));
  if(action==='force')service.start({force:true});else await service.skip();
  release({tracks:[{...tracks[0],id:'stale',source:'ncm',url:'/music/old.wav'}],unavailable:[]});await pending;await service.settled();assert.equal(store.getNowPlaying(),null);assert.equal(JSON.parse(fs.readFileSync(path.join(userDir,'playlists.json'))).collections.length,1);assert.equal(store.getOnboarding().status,action==='force'?'in_progress':'skipped');
 }
});
test('用户在选歌时切歌，完成的歌单仍保存但不抢回播放',async()=>{
 let release;const {service,store,events,userDir}=setup({resolvePlaylist:()=>new Promise(r=>{release=r})});await begin(service);const pending=service.handleTurn('先这样');while(!release)await new Promise(r=>setImmediate(r));store.setNowPlaying({id:'manual'});store.setQueue([{id:'manual-next'}]);release({tracks:[{...tracks[0],id:'initial',url:'/music/ok.wav',source:'ncm'}],unavailable:[]});await pending;
 assert.equal(store.getNowPlaying().id,'manual');assert.equal(store.getQueue()[0].id,'manual-next');assert.equal(JSON.parse(fs.readFileSync(path.join(userDir,'playlists.json'))).collections.length,2);assert.equal(events.find(e=>e.type==='onboarding_completed').payload.autoplay,false);assert.match(events.find(e=>e.payload.phase==='completed').payload.text,/不打断/);
});
test('推荐JSON失败不回滚已保存的档案，不重复首次问候',async()=>{
 const {service,store,userDir}=setup();const original=service.requestJson;service.requestJson=request=>{if(request.systemPrompt.includes('首份时区定制'))throw new Error('bad json');return original(request)};await begin(service);await service.handleTurn('先这样');assert.equal(store.getOnboarding().status,'completed');assert.equal(store.getOnboarding().playlistStatus,'error');assert.equal(service.start().onboardingTriggered,false);assert.ok(fs.existsSync(path.join(userDir,'profile.json')));
});
test('拒绝非法原歌单、写入失败回滚、重复生成仅更新固定id',()=>{
 const {userDir}=setup(),playlist={id:'onboarding-initial',tracks:[]};saveInitialPlaylist(userDir,playlist);saveInitialPlaylist(userDir,playlist);assert.equal(JSON.parse(fs.readFileSync(path.join(userDir,'playlists.json'))).collections.length,2);
 const old=fs.readFileSync(path.join(userDir,'playlists.json'),'utf8');assert.throws(()=>saveInitialPlaylist(userDir,{...playlist,name:'new'},()=>{throw new Error('disk failure')}),/disk failure/);assert.equal(fs.readFileSync(path.join(userDir,'playlists.json'),'utf8'),old);
 fs.writeFileSync(path.join(userDir,'playlists.json'),'{bad');assert.throws(()=>saveInitialPlaylist(userDir,playlist),/未覆盖/);assert.equal(fs.readFileSync(path.join(userDir,'playlists.json'),'utf8'),'{bad');
});
test('首份歌单仅网易云完整音轨，不扫描本地、不接受其他来源和试听',async()=>{
 let online=0;const row={...tracks[0],id:'ncm:91',source:'ncm',url:'/api/music/stream/ncm/91'};
 const options={localSearch:()=>{throw Error('禁止扫描本地');},onlineSearch:async()=>{online++;return [row];}};
 assert.equal((await resolveInitialTrack(tracks[0],options)).track.id,'ncm:91');assert.equal(online,1);
 options.onlineSearch=async()=>[];assert.deepEqual(await resolveInitialTrack(tracks[0],options),{track:null});
 options.onlineSearch=async()=>{throw Error('offline');};assert.deepEqual(await resolveInitialTrack(tracks[0],options),{track:null});
 for(const source of ['preview','local','audius'])assert.equal((await resolveInitialPlaylist([tracks[0]],{resolve:async()=>({track:{...row,source}})})).tracks.length,0);
});
test('推荐必须4–6首、禁重复且把雷区与未知天气送入模型',async()=>{
 assert.throws(()=>validateInitialPlaylist({...suggestion(),tracks:tracks.slice(0,3)}));assert.throws(()=>validateInitialPlaylist({...suggestion(),tracks:[tracks[0],tracks[0],tracks[2],tracks[3]]}));
 let captured;await recommendInitialPlaylist(profile().profile,{timezone:'UTC'},{weather:{status:'unconfigured'}},{requestJson:async request=>{captured=request;return suggestion()}});assert.match(captured.systemPrompt,/严格避开dislikes/);assert.deepEqual(JSON.parse(captured.userPrompt).profile.dislikes,['重金属']);
});

test('模型推荐明确被拒绝的歌手时校验失败，不允许偷偷入队',async()=>{
 await assert.rejects(recommendInitialPlaylist({...profile().profile,dislikes:['不听测试歌手']},{timezone:'UTC'},{},{requestJson:async()=>suggestion()}),/明确拒绝/);
});

test('加载状态不恢复已停用来源，保留播放历史与当前支持的队列',()=>{
 const file=path.join(fs.mkdtempSync(path.join(os.tmpdir(),'claudio-retired-source-')),'state.json');
 const retired={id:'retired:1',source:'retired',url:'https://preview.invalid/audio'};
 fs.writeFileSync(file,JSON.stringify({nowPlaying:retired,plays:[retired],queue:[retired,{id:'ncm:901',source:'ncm',url:'/music/ok.wav'}]}));
 const store=new StateStore(file);assert.equal(store.getNowPlaying(),null);assert.equal(store.getQueue().length,1);assert.equal(store.getQueue()[0].id,'ncm:901');assert.deepEqual(store.getRecentPlays(),[retired]);
});
