import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const root=fs.mkdtempSync(path.join(os.tmpdir(),'claudio-one-click-test-'));
process.env.CLAUDIO_DATA_DIR=root;
process.env.CLAUDIO_ENV_PATH=path.join(root,'.env');
process.env.STATE_DB_PATH=path.join(root,'db','state.json');
const {createServer}=await import('../server/index.js');
const {storage}=await import('../server/storage.js');
const {LibrarySettings}=await import('../pwa/library-controller.js');

async function serve(t,desktop={}){
  const server=createServer({authToken:'fixture-token',desktop});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(async()=>{server.closeAllConnections();await new Promise(resolve=>server.close(resolve))});
  const origin=`http://127.0.0.1:${server.address().port}`;
  return (route,options={})=>fetch(origin+route,{method:'POST',...options,headers:{'Content-Type':'application/json','X-Claudio-Token':'fixture-token',...options.headers}});
}

test('清理 API 一次空请求直接执行，固定清理缓存而不依赖预览或确认',async t=>{
  let cleared=0;
  const request=await serve(t,{clearCache:async()=>cleared++});
  const file='1234567812345678.mp3';storage.tts.put(file,Buffer.from('ID3fixture'));storage.tts.pins.clear();
  const response=await request('/api/storage/clear');const data=await response.json();
  assert.equal(response.status,200);assert.equal(data.removed,1);assert.equal(data.browser,true);assert.equal(cleared,1);
  assert.equal(fs.existsSync(storage.tts.file(file)),false);assert.deepEqual(data.errors,[]);
  assert.equal((await request('/api/storage/preview',{body:JSON.stringify({categories:['tts']})})).status,404);
});

test('一键入口仍拒绝未授权与跨来源请求，不允许绕过边界',async t=>{
  let cleared=0;const request=await serve(t,{clearCache:async()=>cleared++});
  const file='2234567812345678.mp3';storage.tts.put(file,Buffer.from('ID3fixture'));storage.tts.pins.clear();
  assert.equal((await request('/api/storage/clear',{headers:{'X-Claudio-Token':'wrong'}})).status,403);
  assert.equal((await request('/api/storage/clear',{headers:{Origin:'https://example.invalid'}})).status,403);
  assert.ok(fs.existsSync(storage.tts.file(file)));assert.equal(cleared,0);
  await storage.clear();
});

test('接口清理锁覆盖浏览器阶段，重入请求返回 409 后仍可恢复',async t=>{
  let release,entered;const started=new Promise(resolve=>entered=resolve);
  const request=await serve(t,{clearCache:()=>{entered();return new Promise(resolve=>release=resolve)}});
  const first=request('/api/storage/clear');await started;
  const blocked=await request('/api/storage/clear');assert.equal(blocked.status,409);await blocked.arrayBuffer();
  release();assert.equal((await first).status,200);assert.equal(storage.clearing,false);
});

function ui(t){
  const elements=new Map();
  for(const id of ['cache-clear','cache-status'])elements.set(id,{id,textContent:id==='cache-clear'?'一键清理缓存':'',disabled:false,dataset:{},attributes:{},setAttribute(k,v){this.attributes[k]=v},removeAttribute(k){delete this.attributes[k]}});
  t.mock.method(globalThis,'fetch',async()=>{throw new Error('unexpected fetch')});
  const previous=globalThis.document;globalThis.document={getElementById:id=>elements.get(id)};
  t.after(()=>{if(previous===undefined)delete globalThis.document;else globalThis.document=previous});
  const panel=Object.create(LibrarySettings.prototype);panel.loadStorage=async()=>{};
  return {panel,button:elements.get('cache-clear'),status:elements.get('cache-status')};
}
const success={removed:2,bytes:1024,skipped:1,errors:[],browser:true};

test('前端点击即发送一次清理请求，清理中禁用且防重复，完成后复原',async t=>{
  const {panel,button,status}=ui(t);let resolve,calls=0;
  t.mock.method(globalThis,'fetch',(url,options)=>{calls++;assert.equal(url,'/api/storage/clear');assert.deepEqual(JSON.parse(options.body),{});return new Promise(done=>resolve=done)});
  const pending=panel.clear();assert.equal(button.disabled,true);assert.equal(button.textContent,'正在清理…');assert.equal(button.attributes['aria-busy'],'true');
  await panel.clear();assert.equal(calls,1);resolve(Response.json(success));await pending;
  assert.equal(button.disabled,false);assert.equal(button.textContent,'一键清理缓存');assert.equal(button.attributes['aria-busy'],undefined);
  assert.match(status.textContent,/已清理 2 个缓存文件/);assert.match(status.textContent,/历史会话和长期记忆已保留/);assert.equal(status.dataset.error,'false');
});

test('前端清理失败显示真实错误并可重试，不留下禁用按钮',async t=>{
  const {panel,button,status}=ui(t);let calls=0;
  t.mock.method(globalThis,'fetch',async()=>++calls===1?Response.json({error:'缓存占用，请重试'},{status:409}):Response.json(success));
  await panel.run('cache',()=>panel.clear(),button);assert.equal(button.disabled,false);assert.equal(button.textContent,'一键清理缓存');assert.equal(status.textContent,'缓存占用，请重试');assert.equal(status.dataset.error,'true');
  await panel.run('cache',()=>panel.clear(),button);assert.equal(calls,2);assert.match(status.textContent,/已清理/);assert.equal(status.dataset.error,'false');
});

test('清理完成后即使容量刷新失败，也不误报清理失败',async t=>{
  const {panel,status}=ui(t);panel.loadStorage=async()=>{throw new Error('refresh failed')};t.mock.method(globalThis,'fetch',async()=>Response.json(success));
  await panel.clear();assert.match(status.textContent,/已清理/);assert.match(status.textContent,/占用统计暂未更新/);assert.equal(status.dataset.error,'false');
});

test('部分清理错误不能伪装为全部成功，仍保留重试入口',async t=>{
  const {panel,status,button}=ui(t);t.mock.method(globalThis,'fetch',async()=>Response.json({...success,browser:false,errors:['fixture denied']}));
  await panel.clear();assert.match(status.textContent,/部分清理未完成：fixture denied/);assert.equal(status.dataset.error,'true');assert.equal(button.disabled,false);
});

test('设置界面没有分类选择、预览或确认，只留清理按钮与折叠策略',()=>{
  const html=fs.readFileSync(new URL('../pwa/index.html',import.meta.url),'utf8');const section=html.split('id="settings-storage"')[1].split('<p class="settings-group-label">')[0];
  assert.equal((section.match(/id="cache-clear"/g)||[]).length,1);assert.doesNotMatch(section,/cache-preview|cache-confirm|cache-consent|cache-categories|cache-refresh/);
  assert.match(section,/<details class="cache-options">/);assert.match(section,/保留历史会话、长期记忆/);
});
