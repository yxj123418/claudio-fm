import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
process.env.CLAUDIO_DATA_DIR=fs.mkdtempSync(path.join(os.tmpdir(),'claudio-onboarding-unit-'));
process.env.CLAUDIO_ENV_PATH=path.join(process.env.CLAUDIO_DATA_DIR,'.env');
const {StateStore}=await import('../server/state.js');
const {OnboardingService,saveProfileFiles,validateProfileResult}=await import('../server/onboarding.js');
const profileResult=()=>({profile:{nickname:'小林',routines:['晚间听歌'],hobbies:['摄影'],favorite_artists:['王菲'],favorite_genres:['民谣'],dislikes:['重金属'],companion_style:'话少一点',summary:'晚间摄影爱好者'},files:{profile_md:'# 用户档案\n小林，喜欢摄影',taste_md:'# 音乐审美与偏好\n王菲、民谣；不听重金属',routines_md:'# 日常作息与听歌场景\n晚间',mood_rules_md:'# 情绪与陪伴规则\n话少一点'},closing_say:'小林，偏好存好了，以后照你的口味来。',first_song_query:''});
function setup(requestJson){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'claudio-profile-test-'));const store=new StateStore(path.join(dir,'db','state.json'));const events=[];
 const service=new OnboardingService({store,userDir:path.join(dir,'user'),requestJson,broadcast:(type,payload)=>events.push({type,payload}),synthesize:async()=>'/tts/test.wav',ttsStatus:()=>({configured:true}),canStart:()=>true,hasApiKey:()=>true,instructions:()=>({persona:'私人电台 DJ',userPersona:'用户人格'})});
 return {dir,store,events,service};
}
function guide({systemPrompt,userPrompt}){if(systemPrompt.includes('建档整理'))return profileResult();const turns=JSON.parse(userPrompt).turnCount;return {say:turns?'喜欢什么歌，又不想听什么？':'你好，怎么称呼你？平时什么时候听歌？',done:turns>=2,skip:false,missing_fields:turns?['music_dislikes']:['nickname']};}
test('首次开始幂等，两轮建档备份原文件、写入五份档案并持久化',async()=>{
 const {service,store,events,dir}=setup(async args=>guide(args));fs.mkdirSync(path.join(dir,'user'));fs.writeFileSync(path.join(dir,'user','taste.md'),'原有偏好');
 assert.equal(service.start().onboardingTriggered,true);assert.equal(service.start().onboardingTriggered,false);await service.settled();
 assert.equal(new Set(events.filter(e=>e.type==='onboarding_message').map(e=>e.payload.id)).size,1);assert.ok(events.some(e=>e.type==='dj_speech'));
 await service.handleTurn('叫我小林，晚间听，爱摄影');await service.handleTurn('喜欢王菲、民谣，不听重金属，话少一点');
 assert.equal(store.getOnboarding().status,'completed');assert.deepEqual(store.getOnboarding().collectedTurns,[]);assert.equal(service.status().profile.nickname,'小林');
 for(const name of ['profile.json','profile.md','taste.md','routines.md','mood-rules.md'])assert.ok(fs.existsSync(path.join(dir,'user',name)),name);
 const backups=fs.readdirSync(path.join(dir,'user','.backup'));assert.equal(backups.length,1);assert.equal(fs.readFileSync(path.join(dir,'user','.backup',backups[0],'taste.md'),'utf8'),'原有偏好');
 assert.equal(new StateStore(store.filePath).getOnboarding().status,'completed');assert.equal(service.start().onboardingTriggered,false);assert.ok(events.some(e=>e.type==='onboarding_completed'));
});
test('跳过可取消在途问候；force 重新建档不受旧结果污染',async()=>{
 let resolve;const {service,store,events}=setup(()=>new Promise(r=>{resolve=r}));service.start();await new Promise(r=>setImmediate(r));
 await service.skip();resolve({say:'过期问候',done:false,skip:false,missing_fields:[]});await service.settled();assert.equal(store.getOnboarding().status,'skipped');assert.ok(!events.some(e=>e.payload.text==='过期问候'));
 service.requestJson=async args=>guide(args);assert.equal(service.start({force:true}).onboardingTriggered,true);await service.settled();assert.equal(store.getOnboarding().status,'in_progress');
});
test('整理失败保留旧文件与采集记录，不误标完成；重试可恢复',async()=>{
 let failing=true;const {service,store,dir}=setup(async args=>{if(args.systemPrompt.includes('建档整理')&&failing)throw new Error('invalid JSON');return guide(args)});
 fs.mkdirSync(path.join(dir,'user'));fs.writeFileSync(path.join(dir,'user','taste.md'),'保留内容');service.start();await service.settled();
 await service.handleTurn('小林，喜欢摄影');const result=await service.handleTurn('先这样');assert.ok(result.serviceError);assert.equal(store.getOnboarding().status,'in_progress');assert.ok(store.getOnboarding().collectedTurns.length>=3);assert.equal(fs.readFileSync(path.join(dir,'user','taste.md'),'utf8'),'保留内容');
 failing=false;await service.handleTurn('再试一次，先这样');assert.equal(service.status().status,'completed');
});
test('缺失项目明确待后续了解，四轮强制收口，明确跳过立即切回',async()=>{
 const {service,store}=setup(async args=>args.systemPrompt.includes('建档整理')?{...profileResult(),profile:{...profileResult().profile,hobbies:[],routines:[]}}:{say:'还有什么偏好？',done:false,skip:false,missing_fields:['hobbies']});service.start();await service.settled();
 for(let i=0;i<4;i++)await service.handleTurn('偏好'+i);assert.equal(service.status().status,'completed');assert.match(fs.readFileSync(path.join(service.userDir,'routines.md'),'utf8'),/待后续了解/);
 service.start({force:true});await service.settled();await service.handleTurn('先跳过');assert.equal(store.getOnboarding().status,'skipped');
});

test('原子提交遇到rename失败，逐字恢复旧文件，不误提交状态',()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'claudio-profile-rollback-'));
 const names=['profile.md','taste.md','routines.md','mood-rules.md','profile.json'];for(const name of names)fs.writeFileSync(path.join(root,name),'original-'+name);
 let failed=false,completed=false;
 const io=new Proxy(fs,{get(target,key){if(key==='renameSync')return (from,to)=>{if(!failed&&to===path.join(root,'routines.md')){failed=true;throw new Error('injected disk error')}return fs.renameSync(from,to)};return target[key]}});
 assert.throws(()=>saveProfileFiles(root,validateProfileResult(profileResult()),()=>{completed=true},io),/injected disk/);
 assert.equal(completed,false);for(const name of names)assert.equal(fs.readFileSync(path.join(root,name),'utf8'),'original-'+name);
 assert.equal(fs.readdirSync(root).filter(name=>name.endsWith('.tmp')).length,0);
});
test('状态保存失败同样回滚；JSON缺少档案字段不能被标记完成',()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'claudio-profile-state-fail-'));fs.writeFileSync(path.join(root,'taste.md'),'keep');
 assert.throws(()=>saveProfileFiles(root,validateProfileResult(profileResult()),()=>{throw new Error('state unavailable')}),/state unavailable/);
 assert.equal(fs.readFileSync(path.join(root,'taste.md'),'utf8'),'keep');assert.equal(fs.existsSync(path.join(root,'profile.json')),false);
 assert.throws(()=>validateProfileResult({...profileResult(),profile:{nickname:'malformed'}}),/字段不完整/);
});
test('force重开时旧整理结果作废，不覆盖当前档案',async()=>{
 let resolve;const {service,store}=setup(async args=>args.systemPrompt.includes('建档整理')?new Promise(r=>{resolve=r}):guide(args));
 service.start();await service.settled();await service.handleTurn('小林，摄影');const old=service.handleTurn('先这样');
 while(!resolve)await new Promise(r=>setImmediate(r));service.start({force:true});const newId=store.getOnboarding().sessionId;
 resolve(profileResult());await old;await service.settled();assert.equal(store.getOnboarding().sessionId,newId);assert.equal(store.getOnboarding().status,'in_progress');assert.equal(fs.existsSync(path.join(service.userDir,'profile.json')),false);
});
test('并发用户回合按顺序采集，恢复服务能继续未完成建档',async()=>{
 const {service,store}=setup(async args=>guide(args));service.start();await service.settled();
 await Promise.all([service.handleTurn('第一条：叫我小林'),service.handleTurn('第二条：民谣，不听重金属')]);
 assert.equal(store.getOnboarding().status,'completed');assert.equal(store.getRecentMessages().filter(m=>m.role==='user').length,2);
 service.start({force:true});await service.settled();await service.handleTurn('叫我小林');
 const freshStore=new StateStore(store.filePath),fresh=new OnboardingService({store:freshStore,userDir:service.userDir,requestJson:async args=>guide(args),broadcast:()=>{},ttsStatus:()=>({configured:false}),canStart:()=>true,instructions:()=>({persona:'电台',userPersona:''})});
 await fresh.handleTurn('喜欢民谣，不听重金属');assert.equal(freshStore.getOnboarding().status,'completed');
});

test('拒绝符号链接的目标目录，不能将生成文件写到外部',t=>{
 const base=fs.mkdtempSync(path.join(os.tmpdir(),'claudio-profile-link-')),external=path.join(base,'external'),link=path.join(base,'link');fs.mkdirSync(external);
 try{fs.symlinkSync(external,link,process.platform==='win32'?'junction':'dir')}catch(error){if(['EPERM','EACCES'].includes(error.code)){t.skip('host disallows symbolic links');return}throw error}
 assert.throws(()=>saveProfileFiles(link,validateProfileResult(profileResult()),()=>{}),/符号链接|目录联接/);assert.deepEqual(fs.readdirSync(external),[]);
});

test('进度已持久化但问候未落地时，重启只恢复一次问候',async()=>{
 const {service,store}=setup(async args=>guide(args));store.updateOnboarding({status:'in_progress',sessionId:'interrupted-greeting',collectedTurns:[],turnCount:0});
 assert.equal(service.status().needsGreeting,true);assert.equal(service.start({automatic:true}).onboardingTriggered,true);assert.equal(service.start({automatic:true}).onboardingTriggered,false);
 await service.settled();assert.equal(store.getRecentMessages().filter(m=>m.reason==='onboarding_greeting').length,1);assert.equal(service.status().needsGreeting,false);
});

test('未完成的局部profile.json不能跳过首次建档',async()=>{
 const {service}=setup(async args=>guide(args));fs.mkdirSync(service.userDir);fs.writeFileSync(path.join(service.userDir,'profile.json'),JSON.stringify({profile:{nickname:'未完成'}}));
 assert.equal(service.status().status,'pending');assert.equal(service.start().onboardingTriggered,true);await service.settled();
});
