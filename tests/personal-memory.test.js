import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const root=fs.mkdtempSync(path.join(os.tmpdir(),'claudio-personal-memory-'));
process.env.CLAUDIO_DATA_DIR=root;process.env.CLAUDIO_ENV_PATH=path.join(root,'.env');
const {StateStore}=await import('../server/state.js');
const fresh=()=>new StateStore(path.join(root,crypto.randomUUID(),'state.json'));
const fact=(category,subject,value,evidence=value)=>({category,subject,value,evidence,confidence:0.95});
test('真正的记忆是事实而不是每轮聊天副本；语义去重和更正',()=>{
 const s=fresh();const m=s.addMessage({role:'user',text:'我每天晚上十一点睡觉'});
 assert.equal(s.listPersonalMemory().total,0);
 s.applyMemoryFacts([fact('routine','睡觉时间','每天晚上十一点','我每天晚上十一点睡觉')],{sourceId:m.id});
 s.applyMemoryFacts([fact('routine','睡觉时间','每天晚上十一点')]);
 assert.equal(s.listPersonalMemory().total,1);
 s.applyMemoryFacts([fact('routine','睡觉时间','现在晚上十点')]);
 assert.equal(s.listPersonalMemory().items[0].value,'现在晚上十点');
});
test('单条永久删除保留聊天、其他事实及喜欢；重启不会恢复',()=>{
 const s=fresh();const m=s.addMessage({role:'user',text:'我爱园艺'});
 s.applyMemoryFacts([fact('hobby','园艺','喜欢园艺')],{sourceId:m.id});
 s.applyMemoryFacts([fact('music_dislike','摇滚','不喜欢重摇滚')]);
 s.likeTrack({id:'song',title:'保留歌曲'});
 const item=s.listPersonalMemory().items.find(x=>x.category==='hobby');
 s.deletePersonalMemory({id:item.id,revision:s.getMemoryRevision()});
 const again=new StateStore(s.filePath);assert.equal(again.listPersonalMemory().items.some(x=>x.id===item.id),false);
 assert.equal(again.getRecentMessages().length,1);assert.equal(again.getAgentMemory().likedTracks.length,1);
 assert.equal(again.getContextMessages().some(x=>x.id===m.id),false);
});
test('清空只删长期记忆；旧偏好归档也移除；异步旧任务不能写回',()=>{
 const s=fresh();s.rememberTaste('旧偏好');s.likeTrack({id:'song',title:'旧收藏'});s.addMessage({role:'user',text:'保留历史'});
 const epoch=s.getMemoryEpoch();s.applyMemoryFacts([fact('hobby','园艺','喜欢园艺')]);
 s.deletePersonalMemory({all:true,revision:s.getMemoryRevision()});
 assert.equal(s.listPersonalMemory().total,0);assert.equal(s.archive.page({type:'taste'}).total,0);assert.equal(s.archive.page({type:'like'}).total,0);
 assert.equal(s.archive.page({type:'message'}).total,1);
 assert.equal(s.applyMemoryFacts([fact('hobby','园艺','喜欢园艺')],{expectedEpoch:epoch}),false);
 assert.equal(new StateStore(s.filePath).listPersonalMemory().total,0);
});
test('过期情绪退出上下文；删除过期项仍可操作',()=>{
 const s=fresh();s.applyMemoryFacts([fact('emotion','当前心情','难过')],{now:0});
 assert.equal(s.getPersonalMemoryContext('',{now:25*3600000}).length,0);
 assert.equal(s.listPersonalMemory().items[0].expired,true);
});
test('删除使用乐观锁；写盘失败不丢内存或文件',t=>{
 const s=fresh();s.applyMemoryFacts([fact('nickname','称呼','小雨')]);const old=s.getMemoryRevision();
 s.applyMemoryFacts([fact('hobby','阅读','喜欢阅读')]);
 assert.throws(()=>s.deletePersonalMemory({all:true,revision:old}),{status:409});
 const before=structuredClone(s.data);t.mock.method(s,'_save',()=>{throw new Error('磁盘拒绝')});
 assert.throws(()=>s.deletePersonalMemory({all:true,revision:s.getMemoryRevision()}),/磁盘拒绝/);assert.deepEqual(s.data,before);
});

test('应用生成的档案及备份中的对应字段也擦除，保留其他偏好及手写文件',()=>{
 const dir=path.join(root,crypto.randomUUID()),userDir=path.join(dir,'user'),backup=path.join(userDir,'.backup','first');fs.mkdirSync(backup,{recursive:true});
 const record={status:'completed',profile:{nickname:'唯一秘密昵称',hobbies:['摄影'],favorite_artists:['王菲'],favorite_genres:[],routines:[],dislikes:[]},files:{profile_md:'# 档案\n唯一秘密昵称，摄影',taste_md:'王菲',routines_md:'',mood_rules_md:''}};
 for(const folder of [userDir,backup]){fs.writeFileSync(path.join(folder,'profile.json'),JSON.stringify(record));fs.writeFileSync(path.join(folder,'profile.md'),record.files.profile_md)}
 fs.writeFileSync(path.join(userDir,'custom.md'),'手写内容应保留');
 const s=new StateStore(path.join(dir,'state.json'),{userDir});const name=s.listPersonalMemory().items.find(x=>x.category==='nickname');
 s.deletePersonalMemory({id:name.id,revision:s.getMemoryRevision()});
 for(const folder of [userDir,backup]){assert.doesNotMatch(fs.readFileSync(path.join(folder,'profile.json'),'utf8'),/唯一秘密昵称/);assert.doesNotMatch(fs.readFileSync(path.join(folder,'profile.md'),'utf8'),/唯一秘密昵称/)}
 assert.equal(fs.readFileSync(path.join(userDir,'custom.md'),'utf8'),'手写内容应保留');
 const again=new StateStore(s.filePath,{userDir});assert.equal(again.listPersonalMemory().items.some(x=>x.category==='nickname'),false);assert.ok(again.listPersonalMemory().items.some(x=>x.value==='摄影'));
});
test('先改昵称再删除，历史自动档案中的旧昵称也不会残留',()=>{
 const dir=path.join(root,crypto.randomUUID()),userDir=path.join(dir,'user');fs.mkdirSync(userDir,{recursive:true});
 fs.writeFileSync(path.join(userDir,'profile.json'),JSON.stringify({status:'completed',profile:{nickname:'原来的昵称'},files:{profile_md:'原来的昵称',taste_md:'',routines_md:'',mood_rules_md:''}}));
 const s=new StateStore(path.join(dir,'state.json'),{userDir});s.applyMemoryFacts([fact('nickname','称呼','新的昵称')]);
 const name=s.listPersonalMemory().items[0];s.deletePersonalMemory({id:name.id,revision:s.getMemoryRevision()});
 assert.doesNotMatch(fs.readFileSync(path.join(userDir,'profile.json'),'utf8'),/原来的昵称|新的昵称/);
});
test('归档重写失败留下删除意图，重启完成且没有重新导入',t=>{
 const s=fresh();s.rememberTaste('应彻底移除');s.addMessage({role:'user',text:'保留对话'});
 t.mock.method(s.archive,'removePersonalMemory',()=>{throw new Error('模拟占用')});
 assert.throws(()=>s.deletePersonalMemory({all:true,revision:s.getMemoryRevision()}),/模拟占用/);
 assert.ok(JSON.parse(fs.readFileSync(s.filePath)).pendingMemoryDeletion);
 const resumed=new StateStore(s.filePath);assert.equal(resumed.listPersonalMemory().total,0);assert.equal(resumed.archive.page({type:'taste'}).total,0);assert.equal(resumed.getRecentMessages().length,1);assert.equal(resumed.data.pendingMemoryDeletion,undefined);
});
test('明确修正可以替换相反偏好，不影响其他爱好',()=>{
 const s=fresh();s.applyMemoryFacts([fact('music_like','重摇滚','喜欢重摇滚'),fact('hobby','摄影','喜欢摄影')]);
 const old=s.listPersonalMemory().items.find(x=>x.category==='music_like');
 s.applyMemoryFacts([{...fact('music_dislike','重摇滚','现在不喜欢重摇滚'),supersedes:[old.id]}]);
 assert.equal(s.listPersonalMemory().total,2);assert.equal(s.listPersonalMemory().items.some(x=>x.id===old.id),false);assert.ok(s.listPersonalMemory().items.some(x=>x.category==='hobby'));
});

test('擦除自动档案时中途写入失败，重启仍完成所有副本擦除',t=>{
 const dir=path.join(root,crypto.randomUUID()),userDir=path.join(dir,'user');fs.mkdirSync(userDir,{recursive:true});
 const record={status:'completed',profile:{nickname:'中断删除测试名',hobbies:['中断删除测试兴趣']},files:{profile_md:'中断删除测试名与中断删除测试兴趣',taste_md:'',routines_md:'',mood_rules_md:''}};
 fs.writeFileSync(path.join(userDir,'profile.json'),JSON.stringify(record));fs.writeFileSync(path.join(userDir,'profile.md'),record.files.profile_md);
 const s=new StateStore(path.join(dir,'state.json'),{userDir}),rename=fs.renameSync;
 const mock=t.mock.method(fs,'renameSync',(from,to)=>{if(to===path.join(userDir,'profile.json'))throw new Error('模拟原子提交被占用');return rename(from,to)});
 assert.throws(()=>s.deletePersonalMemory({all:true,revision:s.getMemoryRevision()}),/模拟原子提交被占用/);mock.mock.restore();
 const again=new StateStore(s.filePath,{userDir});assert.equal(again.listPersonalMemory().total,0);assert.doesNotMatch(fs.readFileSync(path.join(userDir,'profile.json'),'utf8'),/中断删除测试/);assert.doesNotMatch(fs.readFileSync(path.join(userDir,'profile.md'),'utf8'),/中断删除测试/);
});

test('文件硬链接属于保护边界，删除流程停止而不改写共享内容',()=>{
 const dir=path.join(root,crypto.randomUUID()),userDir=path.join(dir,'user');fs.mkdirSync(userDir,{recursive:true});
 const record={status:'completed',profile:{nickname:'硬链接保护'},files:{profile_md:'硬链接保护',taste_md:'',routines_md:'',mood_rules_md:''}};
 fs.writeFileSync(path.join(userDir,'profile.json'),JSON.stringify(record));fs.writeFileSync(path.join(dir,'protected.md'),'硬链接保护');fs.linkSync(path.join(dir,'protected.md'),path.join(userDir,'profile.md'));
 const s=new StateStore(path.join(dir,'state.json'),{userDir});assert.throws(()=>s.deletePersonalMemory({all:true,revision:s.getMemoryRevision()}),/普通文件/);assert.equal(fs.readFileSync(path.join(dir,'protected.md'),'utf8'),'硬链接保护');
});
