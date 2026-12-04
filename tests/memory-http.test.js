import {mockIntentFetch} from './helpers/intent-fixture.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'claudio-memory-http-'));
process.env.CLAUDIO_DATA_DIR=dir;process.env.CLAUDIO_ENV_PATH=path.join(dir,'.env');
const {createServer}=await import('../server/index.js');
const {state,StateStore}=await import('../server/state.js');
const {config}=await import('../server/config.js');
const {memoryLearning}=await import('../server/memory-learning.js');
const {assembleContextWindow}=await import('../server/context.js');
const nativeFetch=globalThis.fetch;
const server=createServer({authToken:'memory-test'});await new Promise(r=>server.listen(0,'127.0.0.1',r));
const base='http://127.0.0.1:'+server.address().port;
const headers={'Content-Type':'application/json','X-Claudio-Token':'memory-test'};
const request=(route,method='GET',body,extra={})=>nativeFetch(base+route,{method,headers:{...headers,...extra},...(body===undefined?{}:{body:JSON.stringify(body)})});
test.after(async()=>{await memoryLearning.drain();server.closeAllConnections();await new Promise(r=>server.close(r))});
test('真实 HTTP 聊天先返回，后台模型再整理；单选/清空经鉴权并持久化且历史独立',async t=>{
 state.data=new StateStore(path.join(dir,'initial.json')).data;state.updateOnboarding({status:'skipped'});
 Object.assign(config.deepseek,{channel:'custom',apiBase:'http://memory-fixture.invalid/v1',apiKey:'fixture-only',model:'fixture'});config.fish.apiKey='';config.weather.apiKey='';config.feishu.appId='';
 let release,started,finished=false,calls=0;const ready=new Promise(r=>started=r),wait=new Promise(r=>release=r);
 mockIntentFetch(t,async (url,init)=>{
   if(!String(url).includes('memory-fixture.invalid'))return nativeFetch(url,init);
   const data=JSON.parse(init.body),prompt=data.messages[0].content;
   if(prompt.includes('用户记忆整理器')){calls++;started();await wait;finished=true;return Response.json({choices:[{message:{content:JSON.stringify({facts:[
     {category:'nickname',subject:'称呼',value:'阿林',evidence:'叫我阿林',confidence:1},
     {category:'hobby',subject:'摄影',value:'喜欢摄影',evidence:'喜欢摄影',confidence:.99},
     {category:'music_dislike',subject:'重金属',value:'不想听重金属',evidence:'不想听重金属',confidence:.99},
   ]})}}]})}
   return Response.json({choices:[{message:{content:JSON.stringify({say:'好，我们聊聊。',intent:'chat_only',actions:[],play:[]})}}]});
 });
 const response=await request('/api/chat','POST',{message:'叫我阿林，我喜欢摄影，不想听重金属。'});assert.equal(response.status,200);assert.equal(finished,false);assert.match((await response.json()).message.text,/好/);
 const task=memoryLearning.drain();await ready;assert.equal(state.listPersonalMemory().total,0);release();await task;assert.equal(calls,1);
 let result=await(await request('/api/memory')).json();assert.equal(result.total,3);assert.ok(result.items.every(item=>item.category!=='message'));
 const context=await assembleContextWindow({userInput:'推荐点歌'});assert.ok(context.fragments.memory.personalFacts.some(item=>item.value==='不想听重金属'));
 const nickname=result.items.find(item=>item.category==='nickname');
 assert.equal((await request('/api/memory','DELETE',{id:nickname.id,revision:result.revision,confirmed:true},{'X-Claudio-Token':''})).status,403);
 assert.equal((await request('/api/memory','DELETE',{id:nickname.id,revision:result.revision,confirmed:true},{Origin:'https://evil.invalid'})).status,403);
 assert.equal((await request('/api/memory','DELETE',{id:nickname.id,revision:result.revision})).status,400);
 assert.equal((await request('/api/memory','DELETE',{id:nickname.id,revision:result.revision,confirmed:true})).status,200);
 assert.equal((await request('/api/memory','DELETE',{all:true,revision:result.revision,confirmed:true})).status,409);
 const after=await assembleContextWindow({userInput:'你好'});assert.doesNotMatch(JSON.stringify(after.fragments.memory),/阿林/);assert.equal(state.getRecentMessages().length,2);
 result=await(await request('/api/memory')).json();assert.equal(result.total,2);
 assert.equal((await request('/api/memory','DELETE',{all:true,revision:result.revision,confirmed:true})).status,200);
 assert.equal((await(await request('/api/memory')).json()).total,0);assert.equal((await(await request('/api/history?type=message')).json()).total,2);
 const again=new StateStore(state.filePath);assert.equal(again.listPersonalMemory().total,0);assert.equal(again.getRecentMessages().length,2);
});

test('生成档案统一走结构化层；更新称呼后不会被旧 Markdown 覆盖，手写偏好仍可用',async()=>{
 const {reloadContext}=await import('../server/context.js');
 const record={status:'completed',profile:{nickname:'旧称呼甲',hobbies:['摄影'],dislikes:['重金属']},files:{profile_md:'# 用户档案\n旧称呼甲',taste_md:'# 音乐偏好\n重金属',routines_md:'',mood_rules_md:''}};
 fs.mkdirSync(config.paths.userDir,{recursive:true});fs.writeFileSync(path.join(config.paths.userDir,'profile.json'),JSON.stringify(record));
 for(const [key,name] of [['profile_md','profile.md'],['taste_md','taste.md'],['routines_md','routines.md'],['mood_rules_md','mood-rules.md']])fs.writeFileSync(path.join(config.paths.userDir,name),record.files[key]);
 state.importProfileMemory(record);state.applyMemoryFacts([{category:'nickname',subject:'称呼',value:'新称呼乙',confidence:1}]);reloadContext();
 let context=await assembleContextWindow({userInput:'你好'});assert.doesNotMatch(context.systemPrompt,/旧称呼甲/);assert.ok(context.fragments.memory.personalFacts.some(f=>f.value==='新称呼乙'));
 const id=state.listPersonalMemory().items.find(item=>item.category==='nickname').id;state.deletePersonalMemory({id,revision:state.getMemoryRevision()});reloadContext();
 context=await assembleContextWindow({userInput:'你好'});assert.doesNotMatch(context.systemPrompt+context.userPrompt,/旧称呼甲|新称呼乙/);
 fs.writeFileSync(path.join(config.paths.userDir,'taste.md'),'手工指定喜欢巴洛克');reloadContext();context=await assembleContextWindow({userInput:'给我推荐音乐'});assert.match(context.systemPrompt,/手工指定喜欢巴洛克/);
});
