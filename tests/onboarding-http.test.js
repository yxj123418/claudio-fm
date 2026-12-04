import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
const root=fs.mkdtempSync(path.join(os.tmpdir(),'claudio-onboarding-http-'));
const initialNames=['Radio Summary','Radio Followup','Initial Third','Initial Fourth'];
process.env.CLAUDIO_DATA_DIR=root;process.env.CLAUDIO_ENV_PATH=path.join(root,'.env');process.env.STATE_DB_PATH=path.join(root,'state.json');
for(const key of ['DEEPSEEK_API_KEY','DEEPSEEK_OFFICIAL_API_KEY','FISH_API_KEY','OPENWEATHER_API_KEY','FEISHU_APP_ID','FEISHU_APP_SECRET'])process.env[key]='';
const {config}=await import('../server/config.js');
const {ncmClient}=await import('../server/ncm-service.js');
const nativeFetch=globalThis.fetch;
const {createServer}=await import('../server/index.js');
const {state,StateStore}=await import('../server/state.js');
const {onboarding}=await import('../server/onboarding.js');
const {settleSpeechStreams}=await import('../server/tts-stream.js');
const {applyAiPatch,createAiSettings}=await import('../server/ai-channels.js');
const {streamHub}=await import('../server/ws.js');
let base,gateway,server,calls,mode,events,ws;
const profile=()=>({profile:{nickname:'小林',routines:['深夜听歌'],hobbies:['摄影'],favorite_artists:['王菲'],favorite_genres:['民谣'],dislikes:['重金属'],companion_style:'克制',summary:'喜欢摄影与深夜民谣'},files:{profile_md:'# 用户档案\n昵称：小林；爱好摄影',taste_md:'# 音乐审美与偏好\n喜欢王菲和民谣；避开重金属',routines_md:'# 日常作息与听歌场景\n深夜听歌',mood_rules_md:'# 情绪与陪伴规则\n克制'},closing_say:'小林，档案存好了，下回就照你的口味来。',first_song_query:''});
const wait=async predicate=>{for(let i=0;i<200;i++){if(predicate())return;await new Promise(r=>setTimeout(r,10));}throw new Error('等待事件超时')};
const get=async route=>(await fetch(base+route)).json();
const post=async(route,body={})=>{const response=await fetch(base+route,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});return {response,data:await response.json()}};
test.before(async()=>{
 gateway=http.createServer(async(req,res)=>{
  let body='';for await(const part of req)body+=part;const request=JSON.parse(body);calls.push({url:req.url,authorization:req.headers.authorization,request});
  if(req.url==='/v1/tts'){res.writeHead(200,{'Content-Type':'audio/mpeg'});res.end('ID3fixture');return;}
  if(mode==='unauthorized'){res.writeHead(401);res.end('bad key');return;}
  if(mode==='timeout'){await new Promise(r=>setTimeout(r,120));res.end('{}');return;}
  if(mode==='unsupported'&&request.response_format){res.writeHead(400);res.end('unsupported response_format');return;}
  const system=request.messages[0].content, prompt=request.messages[1].content;
  if(mode==='nonjson'||mode==='profile-nonjson'&&system.includes('建档整理')||mode==='playlist-nonjson'&&system.includes('首份时区定制歌单')){res.end(JSON.stringify({choices:[{message:{content:'not JSON'}}]}));return;}
  let result={requires:[],say:'小林，我记得你喜欢王菲和民谣，会避开重金属。',reason:'fixture',play:[],actions:[]};
  if(system.includes('建档整理'))result=profile();
  else if(system.includes('首份时区定制歌单'))result={playlist_title:'时区定制测试歌单',playlist_reason:'符合用户时段与口味',closing_say:'小林，档案存好了。',tracks:initialNames.map((title,i)=>({artist:'Fixture '+i,title,reason:'柔和旋律适合此刻听歌'}))};
  else if(system.includes('建档采集')){const count=JSON.parse(prompt).turnCount;result={say:count?'平时喜欢什么歌手，有不想听的类型吗？':'你好呀，怎么称呼你？常在什么时候听歌？',done:count>=2,skip:false,missing_fields:count?['music_dislikes']:['nickname']};}
  if(system.includes('requiresAction'))result={requiresAction:false};
  const content=mode==='fenced'?'```json\n'+JSON.stringify(result)+'\n```':JSON.stringify(result);
  res.setHeader('Content-Type','application/json');res.end(JSON.stringify({choices:[{message:{content}}]}));
 });await new Promise(r=>gateway.listen(0,'127.0.0.1',r));
 server=createServer();await new Promise(r=>server.listen(0,'127.0.0.1',r));base='http://127.0.0.1:'+server.address().port;
});
test.beforeEach(async t=>{
 t.mock.method(ncmClient,'request',async(name,p)=>{if(name==='song_url_v1')return {data:[{url:'https://m1.music.126.net/fixture.mp3',code:200}]};return {result:{songs:initialNames.filter(title=>p.keywords?.includes(title)).map(title=>({id:101+initialNames.indexOf(title),name:title,ar:[{name:'Fixture '+initialNames.indexOf(title)}],dt:180000}))}};});
 t.mock.method(globalThis,'fetch',(url,opts)=>String(url).includes('music.126.net')?Promise.resolve(new Response('ID3-audio-fixture',{headers:{'content-type':'audio/mpeg'}})):nativeFetch(url,opts));
 await onboarding.settled();await settleSpeechStreams();mode='ok';calls=[];events=[];
 const directory=fs.mkdtempSync(path.join(root,'case-'));config.paths.userDir=path.join(directory,'user');fs.mkdirSync(config.paths.userDir);onboarding.userDir=config.paths.userDir;
 fs.writeFileSync(path.join(config.paths.userDir,'taste.md'),'原有偏好，不能丢失');
 fs.writeFileSync(path.join(config.paths.userDir,'playlists.json'),JSON.stringify({collections:[{id:'keep-existing',tracks:[]}]}));
 const fresh=new StateStore(path.join(directory,'state.json'));state.filePath=fresh.filePath;state.data=fresh.data;state.archive=fresh.archive;
 config.deepseek=createAiSettings();config.fish.apiKey='';config.weather.apiKey='';config.feishu.appId='';config.deepseek.timeoutMs=2000;
 ws=new WebSocket(base.replace('http','ws')+'/stream');ws.addEventListener('message',event=>events.push(JSON.parse(event.data)));await wait(()=>ws.readyState===1);
});
test.afterEach(async()=>{ws.close();await onboarding.settled()});
test.after(async()=>{for(const socket of streamHub.clients)socket.destroy();server.closeAllConnections();gateway.closeAllConnections();await Promise.all([new Promise(r=>server.close(r)),new Promise(r=>gateway.close(r))]);});
function settings(){return {deepseek:{channel:'custom',apiBase:'http://127.0.0.1:'+gateway.address().port+'/v1',apiKey:'only-a-fixture-key',model:'fixture-model'},fish:{apiKey:'only-tts-fixture',apiBase:'http://127.0.0.1:'+gateway.address().port}}}
test('真实保存设置→主动 WS 问候/TTS→两轮建档→上下文立即读取→重建与重启幂等',async()=>{
 const result=await post('/api/config',{...settings(),timezone:'America/Los_Angeles',utcOffsetMinutes:480});assert.equal(result.data.onboardingTriggered,true);
 assert.equal(state.getOnboarding().timezone,'America/Los_Angeles');
 await wait(()=>events.some(e=>e.type==='dj_speech'));
 const greeting=events.find(e=>e.type==='onboarding_message');assert.match(greeting.payload.text,/怎么称呼/);assert.equal(state.getOnboarding().turnCount,0);
 assert.equal((await post('/api/config',settings())).data.onboardingTriggered,false);assert.equal((await post('/api/onboarding/start')).data.onboardingTriggered,false);
 const first=await post('/api/chat',{message:'叫我小林，我晚上听歌，爱摄影',timezone:'Asia/Shanghai',utcOffsetMinutes:-480});assert.equal(first.data.route,'onboarding');
 await post('/api/chat',{message:'喜欢王菲、民谣，不听重金属，陪伴克制一点'});
 assert.equal((await get('/api/onboarding/status')).status,'completed');assert.equal((await get('/api/onboarding/status')).profile.nickname,'小林');
 assert.equal((await get('/api/onboarding/status')).timezone,'Asia/Shanghai');
 const completed=events.find(e=>e.type==='onboarding_completed');assert.equal(completed.payload.tracks.length,4);assert.equal(completed.payload.tracks[0].title,initialNames[0]);
 assert.equal(state.getNowPlaying().title,initialNames[0]);assert.equal(state.getQueue().length,3);
 const audioResponse=await fetch(base+state.getNowPlaying().url);assert.equal(audioResponse.status,200);assert.equal(Buffer.from(await audioResponse.arrayBuffer()).subarray(0,3).toString(),'ID3');
 const playlistFile=JSON.parse(fs.readFileSync(path.join(config.paths.userDir,'playlists.json')));assert.equal(playlistFile.collections[0].id,'keep-existing');assert.equal(playlistFile.collections[1].id,'onboarding-initial');
 assert.ok(events.some(e=>e.type==='onboarding_completed'));assert.ok(calls.filter(c=>c.url==='/v1/chat/completions').every(c=>c.request.response_format.type==='json_object'&&c.authorization==='Bearer only-a-fixture-key'&&c.request.model==='fixture-model'));
 const disk=JSON.parse(fs.readFileSync(path.join(config.paths.userDir,'profile.json')));assert.equal(disk.status,'completed');assert.equal(disk.profile.nickname,'小林');
 const backup=fs.readdirSync(path.join(config.paths.userDir,'.backup'))[0];assert.equal(fs.readFileSync(path.join(config.paths.userDir,'.backup',backup,'taste.md'),'utf8'),'原有偏好，不能丢失');
 await post('/api/chat',{message:'你还记得我的偏好吗'});const normal=calls.filter(c=>c.url==='/v1/chat/completions'&&c.request.tools).at(-1);const facts=normal.request.messages.at(-1).content;assert.match(facts,/小林/);assert.match(facts,/重金属/);assert.match(facts,/facts/);
 const restored=new StateStore(state.filePath);state.data=restored.data;assert.equal((await post('/api/onboarding/start')).data.onboardingTriggered,false);
 const force=await post('/api/onboarding/start',{force:true});assert.equal(force.data.onboardingTriggered,true);await onboarding.settled();assert.equal((await get('/api/onboarding/status')).status,'in_progress');
 await post('/api/onboarding/skip');assert.equal((await get('/api/onboarding/status')).status,'skipped');assert.equal((await post('/api/onboarding/start')).data.onboardingTriggered,false);
});
test('无效密钥不误标完成；自动重连不循环重试；修改设置后可恢复',async()=>{
 mode='unauthorized';await post('/api/config',settings());await onboarding.settled();const status=await get('/api/onboarding/status');assert.equal(status.status,'pending');assert.ok(status.lastError);assert.equal((await post('/api/onboarding/start',{automatic:true})).data.onboardingTriggered,false);assert.ok(!fs.existsSync(path.join(config.paths.userDir,'profile.json')));
 mode='ok';assert.equal((await post('/api/config',settings())).data.onboardingTriggered,true);await onboarding.settled();assert.equal((await get('/api/onboarding/status')).status,'in_progress');
});
test('严格 JSON 最多重试一次，整理失败保留原文件与对话',async()=>{
 mode='fenced';await post('/api/config',settings());await onboarding.settled();assert.equal(state.getOnboarding().status,'in_progress');
 await post('/api/chat',{message:'小林，摄影'});mode='profile-nonjson';const result=await post('/api/chat',{message:'喜欢民谣，先这样'});assert.ok(result.data.serviceError);assert.equal(state.getOnboarding().status,'in_progress');assert.equal(calls.filter(c=>c.request.messages?.[0].content.includes('建档整理')).length,2);assert.equal(fs.readFileSync(path.join(config.paths.userDir,'taste.md'),'utf8'),'原有偏好，不能丢失');assert.ok(!fs.existsSync(path.join(config.paths.userDir,'profile.json')));
 mode='ok';await post('/api/chat',{message:'先这样'});assert.equal(state.getOnboarding().status,'completed');
});
test('已有完整档案优先于旧 pending 状态，不重复主动问候',async()=>{
 fs.writeFileSync(path.join(config.paths.userDir,'profile.json'),JSON.stringify({...profile(),status:'completed',profileUpdatedAt:'2026-11-28T00:00:00.000Z'}));
 const result=await post('/api/config',settings());assert.equal(result.data.onboardingTriggered,false);assert.equal(state.getOnboarding().status,'completed');assert.equal(calls.length,0);
});

test('兼容渠道拒绝JSON Mode时仅回退一次，仍严格验证JSON',async()=>{
 mode='unsupported';await post('/api/config',settings());await onboarding.settled();
 const requests=calls.filter(c=>c.url==='/v1/chat/completions');assert.equal(requests.length,2);assert.equal(requests[0].request.response_format.type,'json_object');assert.equal(requests[1].request.response_format,undefined);assert.equal(state.getOnboarding().status,'in_progress');
});
test('请求超时保留原文件，状态不能误标完成',async()=>{
 mode='timeout';config.deepseek.timeoutMs=30;await post('/api/config',settings());await onboarding.settled();assert.equal(state.getOnboarding().status,'pending');assert.match(state.getOnboarding().lastError,/超时/);assert.equal(fs.readFileSync(path.join(config.paths.userDir,'taste.md'),'utf8'),'原有偏好，不能丢失');
});

test('推荐生成失败保留已经落盘的档案，状态和API明确返回错误',async()=>{
 await post('/api/config',{...settings(),timezone:'America/New_York'});await onboarding.settled();mode='playlist-nonjson';
 const result=await post('/api/chat',{message:'先这样'});assert.equal(result.data.ok,true);assert.equal(state.getOnboarding().status,'completed');assert.equal(state.getOnboarding().playlistStatus,'error');assert.ok(fs.existsSync(path.join(config.paths.userDir,'profile.json')));assert.ok(result.data.serviceError);assert.equal((await post('/api/onboarding/start')).data.onboardingTriggered,false);
});
test('开始接口采集时区，非法时区和偏移不覆盖已知值',async()=>{
 await post('/api/config',settings());await onboarding.settled();await post('/api/onboarding/start',{force:true,timezone:'Pacific/Auckland',utcOffsetMinutes:-780});await onboarding.settled();
 await post('/api/chat',{message:'你好',timezone:'Invalid/Zone',utcOffsetMinutes:99999});assert.equal(state.getOnboarding().timezone,'Pacific/Auckland');assert.equal(state.getOnboarding().utcOffsetMinutes,-780);
});
