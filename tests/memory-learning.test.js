import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'claudio-memory-learning-'));
process.env.CLAUDIO_DATA_DIR=dir;process.env.CLAUDIO_ENV_PATH=path.join(dir,'.env');
const {StateStore}=await import('../server/state.js');
const {MemoryLearning}=await import('../server/memory-learning.js');
const {validateExtraction}=await import('../server/memory-facts.js');
const fresh=()=>new StateStore(path.join(dir,crypto.randomUUID(),'state.json'));
const output=(evidence)=>({facts:[{category:'hobby',subject:'摄影',value:'喜欢摄影',evidence,confidence:.95}]});
test('仅用户当前原文提供证据；低信心、伪造引用、不支持类别不落盘',()=>{
 const result=validateExtraction({facts:[...output('我喜欢摄影').facts,...output('模型编造的引用').facts,{...output('我喜欢摄影').facts[0],confidence:.5},{...output('我喜欢摄影').facts[0],category:'password'}]},'我喜欢摄影。');
 assert.equal(result.length,1);assert.equal(result[0].value,'喜欢摄影');
});
test('后台采集自动记住明确习惯与爱好，不需要“记住”指令',async()=>{
 const s=fresh(),m=s.addMessage({role:'user',text:'我喜欢摄影。'});let args;
 const learner=new MemoryLearning({store:s,configured:()=>true,requestJson:async value=>{args=value;return output('我喜欢摄影')}});
 assert.equal(learner.enqueue(m),true);assert.equal(s.listPersonalMemory().total,0);await learner.drain();
 assert.equal(s.listPersonalMemory().items[0].value,'喜欢摄影');assert.match(args.userPrompt,/我喜欢摄影/);assert.equal(args.timeoutMs,12000);
});
test('不记录指令、助手消息和明确要求不记住的内容',async()=>{
 const s=fresh();let calls=0;const learner=new MemoryLearning({store:s,configured:()=>true,requestJson:async()=>{calls++;return {facts:[]}}});
 for(const text of ['别记住这些，我喜欢摄影','忘记我喜欢摄影','不要保存我的偏好','密码：MySecret123','API key=sk-long-secret-key-12345'])assert.equal(learner.enqueue(s.addMessage({role:'user',text})),false);
 assert.equal(learner.enqueue(s.addMessage({role:'dj',text:'你喜欢摄影'})),false);await learner.drain();assert.equal(calls,0);
});
test('点击删除后，正在等待模型的结果不可复活任何事实',async()=>{
 const s=fresh(),m=s.addMessage({role:'user',text:'我喜欢摄影'});let resolve,started;
 const begun=new Promise(r=>started=r),pending=new Promise(r=>resolve=r);
 const learner=new MemoryLearning({store:s,configured:()=>true,requestJson:()=>{started();return pending}});learner.enqueue(m);const work=learner.drain();await begun;
 s.deletePersonalMemory({all:true,revision:s.getMemoryRevision()});resolve(output('我喜欢摄影'));await work;
 assert.equal(s.listPersonalMemory().total,0);assert.equal(s.getRecentMessages().length,1);
 // A NEW user statement is allowed; the old archive is never replayed.
 learner.requestJson=async()=>output('我喜欢摄影');learner.enqueue(s.addMessage({role:'user',text:'我喜欢摄影'}));await learner.drain();assert.equal(s.listPersonalMemory().total,1);
});
test('模型错误不把原话兜底存成记忆，并可继续下一轮',async()=>{
 const s=fresh(),learner=new MemoryLearning({store:s,configured:()=>true,requestJson:async()=>{throw new Error('timeout')}});
 learner.enqueue(s.addMessage({role:'user',text:'我喜欢摄影'}));await learner.drain();assert.equal(s.listPersonalMemory().total,0);assert.ok(learner.lastError);
 learner.requestJson=async()=>output('我喜欢摄影');learner.enqueue(s.addMessage({role:'user',text:'我喜欢摄影'}));await learner.drain();assert.equal(s.listPersonalMemory().total,1);assert.equal(learner.lastError,null);
});

test('主聊天尚未结束时清空，迟到的后台入队也不能恢复原消息',async()=>{
 const s=fresh(),m=s.addMessage({role:'user',text:'我喜欢摄影'}),epoch=s.getMemoryEpoch();let calls=0;
 const learner=new MemoryLearning({store:s,configured:()=>true,requestJson:async()=>{calls++;return output('我喜欢摄影')}});
 s.deletePersonalMemory({all:true,revision:s.getMemoryRevision()});
 assert.equal(learner.enqueue(m,{epoch}),false);assert.equal(learner.enqueue(m),false);await learner.drain();assert.equal(calls,0);
 assert.equal(s.applyMemoryFacts(output('我喜欢摄影').facts,{sourceId:m.id}),false);
});
