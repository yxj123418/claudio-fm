import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'claudio-music-account-'));
Object.assign(process.env,{CLAUDIO_DATA_DIR:dir,CLAUDIO_ENV_PATH:path.join(dir,'.env'),STATE_DB_PATH:path.join(dir,'state.json')});
const {createServer}=await import('../server/index.js');const {ncmClient}=await import('../server/ncm-service.js');const {config}=await import('../server/config.js');const request=fetch;let server,base;
test.before(async()=>{server=createServer({authToken:'fixture-token'});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));base='http://127.0.0.1:'+server.address().port});
test.after(async()=>{server.closeAllConnections();await new Promise(resolve=>server.close(resolve))});
test('账号状态接口受桌面认证保护',async()=>{assert.equal((await request(base+'/api/music/status')).status,403)});
test('账号状态端点真实检查资料但不泄露账号资料或 Cookie',async t=>{
 config.ncm.cookie='MUSIC_U=private-fixture';let called=false;
 t.mock.method(ncmClient,'request',async(name,params)=>{called=true;assert.equal(name,'login_status');assert.equal(params.cookie,config.ncm.cookie);return {data:{code:200,account:{id:12345},profile:{userId:12345,nickname:'private-person'}}}});
 const response=await request(base+'/api/music/status?refresh=1',{headers:{'X-Claudio-Token':'fixture-token'}});const text=await response.text();const data=JSON.parse(text);
 assert.equal(data.loggedIn,true);assert.equal(data.status,'logged_in');assert.ok(called);assert.doesNotMatch(text,/private-|12345|MUSIC_U/);
});
test('注销状态不访问上游，不虚称已有登录态',async t=>{
 config.ncm.cookie='';t.mock.method(ncmClient,'request',()=>{throw new Error('unexpected')});
 const data=await (await request(base+'/api/music/status',{headers:{'X-Claudio-Token':'fixture-token'}})).json();assert.equal(data.loggedIn,false);assert.equal(data.status,'guest');
});
