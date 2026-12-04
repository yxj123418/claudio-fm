import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const root=fs.mkdtempSync(path.join(os.tmpdir(),'claudio-chat-deletion-'));
process.env.CLAUDIO_DATA_DIR=root;process.env.CLAUDIO_ENV_PATH=path.join(root,'.env');process.env.STATE_DB_PATH=path.join(root,'api-state.json');
const {StateStore,state}=await import('../server/state.js');
const {createServer}=await import('../server/index.js');
const fresh=name=>new StateStore(path.join(root,name,'state.json'));
const permanent=store=>fs.readFileSync(store.archive.file,'utf8').split('\n').filter(line=>{try{return JSON.parse(line).type!=='message'}catch{return Boolean(line)}}).join('\n');

test('单条删除同时作用于近期列表和超出200条的历史，重启不恢复',()=>{
 const store=fresh('single');store.rememberTaste('保留长期偏好');const old=store.addMessage({role:'user',text:'很早的历史'});
 for(let i=0;i<205;i++)store.addMessage({role:'dj',text:'消息'+i});
 const recent=store.getRecentMessages(1)[0],memory=structuredClone(store.getAgentMemory()),archive=permanent(store);
 assert.equal(store.deleteMessages({id:old.id}).deleted,1);assert.equal(store.deleteMessages({id:recent.id}).deleted,1);
 const reloaded=new StateStore(store.filePath);
 assert.ok(!reloaded.getRecentMessages(200).some(m=>m.id===recent.id));
 assert.equal(reloaded.archive.page({type:'message',query:'很早的历史'}).total,0);
 assert.deepEqual(reloaded.getAgentMemory(),memory);assert.equal(permanent(reloaded),archive);
});
test('清空只删除message记录，偏好、歌曲、永久记忆和损坏行逐字节保留',()=>{
 const store=fresh('all');store.rememberTaste('喜欢木吉他');store.setNowPlaying({id:'ncm:901',title:'音乐继续'});store.updatePrefs({userPersona:'简洁'});
 store.addMessage({role:'user',text:'中文'.repeat(40000)});store.addMessage({role:'dj',text:'待删除'});
 fs.appendFileSync(store.archive.file,'\n{damaged-line\n');const archive=permanent(store),memory=structuredClone(store.getAgentMemory()),song=store.getNowPlaying();
 assert.equal(store.deleteMessages({all:true}).deleted,2);assert.equal(store.archive.page({type:'message'}).total,0);
 const reloaded=new StateStore(store.filePath);assert.deepEqual(reloaded.getRecentMessages(),[]);assert.equal(permanent(reloaded),archive);
 assert.deepEqual(reloaded.getAgentMemory(),memory);assert.deepEqual(reloaded.getNowPlaying(),song);assert.equal(reloaded.getPrefs().userPersona,'简洁');
 const next=reloaded.addMessage({role:'user',text:'新的对话'});assert.equal(next.historyRevision,1);assert.equal(reloaded.archive.page({type:'message'}).total,1);
});
test('首次持久化失败不修改消息或归档',t=>{
 const store=fresh('save-error');store.addMessage({role:'user',text:'必须保留'});const before=structuredClone(store.data),archive=fs.readFileSync(store.archive.file);
 t.mock.method(store,'_save',()=>{throw new Error('磁盘拒绝')});assert.throws(()=>store.deleteMessages({all:true}),/磁盘拒绝/);
 assert.deepEqual(store.data,before);assert.deepEqual(fs.readFileSync(store.archive.file),archive);
});
test('归档删除中断有持久化意图，重启完成删除而不恢复聊天',t=>{
 const store=fresh('resume');store.rememberTaste('不可删除');store.addMessage({role:'user',text:'应删除'});
 const mock=t.mock.method(store.archive,'removeMessages',()=>{throw new Error('模拟归档占用')});assert.throws(()=>store.deleteMessages({all:true}),/模拟归档占用/);
 assert.equal(JSON.parse(fs.readFileSync(store.filePath)).pendingMessageDeletion.all,true);assert.throws(()=>store.addMessage({role:'user',text:'不得混入未完成的清空'}),/模拟归档占用/);mock.mock.restore();
 const reloaded=new StateStore(store.filePath);assert.equal(reloaded.archive.page({type:'message'}).total,0);assert.equal(reloaded.getRecentMessages().length,0);assert.equal(reloaded.getAgentMemory().tasteNotes[0].text,'不可删除');assert.ok(!reloaded.data.pendingMessageDeletion);
});
test('真实API验证鉴权、跨站拒绝、单条和全部删除，长期记忆保留',async()=>{
 const server=createServer({authToken:'isolated-test-token'});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 try{
  const url='http://127.0.0.1:'+server.address().port;
  const del=(body,extra={})=>fetch(url+'/api/messages',{method:'DELETE',headers:{'Content-Type':'application/json','X-Claudio-Token':'isolated-test-token',...extra},body:JSON.stringify(body)});
  state.rememberTaste('API保留记忆');const msg=state.addMessage({role:'user',text:'API聊天'});
  assert.equal((await del({all:true},{'X-Claudio-Token':''})).status,403);
  assert.equal((await del({all:true},{Origin:'https://outside.invalid'})).status,403);
  assert.equal((await del({})).status,400);assert.equal(state.getRecentMessages().length,1);
  assert.equal((await (await del({id:msg.id})).json()).deleted,1);
  state.addMessage({role:'dj',text:'清空测试'});assert.equal((await (await del({all:true})).json()).deleted,1);
  const now=await(await fetch(url+'/api/now',{headers:{'X-Claudio-Token':'isolated-test-token'}})).json();assert.deepEqual(now.messages,[]);assert.equal(now.historyRevision,2);
  assert.equal(state.getAgentMemory().tasteNotes[0].text,'API保留记忆');
 }finally{server.closeAllConnections();await new Promise(resolve=>server.close(resolve))}
});
