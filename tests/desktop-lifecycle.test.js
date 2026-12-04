import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const source=fs.readFileSync(new URL('../desktop/main.cjs',import.meta.url),'utf8');
function harness({packaged=true,smoke=false,lock=true}={}){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'claudio-startup-'));
 const seed=path.join(dir,'developer');fs.mkdirSync(path.join(seed,'db'),{recursive:true});fs.mkdirSync(path.join(seed,'music'));
 fs.writeFileSync(path.join(seed,'.env'),'DEEPSEEK_API_KEY=never-import-fixture');fs.writeFileSync(path.join(seed,'db','state.json'),'private-history-fixture');
 const env={CLAUDIO_SEED_DIR:seed,CLAUDIO_DESKTOP_DATA:path.join(dir,'unexpected-data'),...(smoke?{CLAUDIO_DESKTOP_SMOKE:'1',CLAUDIO_TEST_PARENT_PID:'123',CLAUDIO_DESKTOP_REPORT:path.join(dir,'report.json')}: {})};
 const paths=[],timers=[],handlers=new Map();let quits=0;
 const app={isPackaged:packaged,commandLine:{appendSwitch(){}},setAppUserModelId(){},setPath:(key,value)=>paths.push([key,value]),requestSingleInstanceLock:()=>lock,getPath:()=>path.join(dir,'profile'),getVersion:()=> '0.2.25',quit:()=>quits++,on:(name,fn)=>handlers.set(name,fn),whenReady:()=>({then:()=>({catch(){}})})};
 const context={require:name=>name==='electron'?{app}:name==='./widget.cjs'?{}:name==='./volume-shortcuts.cjs'?require('../desktop/volume-shortcuts.cjs'):require(name),__dirname:path.join(seed,'desktop'),process:{env,execPath:path.join(seed,'Claudio.exe'),kill(){const error=new Error('gone');error.code='ESRCH';throw error}},console:{error(){}},setTimeout:(fn,ms)=>{timers.push({fn,ms,type:'timeout'});return timers.length},setInterval:(fn,ms)=>{timers.push({fn,ms,type:'interval'});return timers.length},clearTimeout(){},clearInterval(){}};
 vm.createContext(context);vm.runInContext(source,context);return {context,env,dir,paths,timers,handlers,quits:()=>quits};
}
test('发行版忽略开发目录和外部数据覆盖，不复制发送者的密钥或历史',()=>{
 const h=harness();const data=h.context.seedData();assert.equal(h.paths.length,0);assert.equal(data,path.join(h.dir,'profile','radio'));
 assert.ok(!fs.existsSync(path.join(data,'.env')));assert.ok(!fs.existsSync(path.join(data,'db','state.json')));assert.equal(h.env.CLAUDIO_MUSIC_DIR,undefined);
 assert.ok(fs.existsSync(path.join(data,'user','taste.md')));
});
test('测试专用数据隔离和父进程退出监测不影响正式用户',()=>{
 const production=harness();production.context.watchSmoke();assert.equal(production.timers.length,0);
 const smoke=harness({smoke:true});assert.equal(smoke.paths[0][1],smoke.env.CLAUDIO_DESKTOP_DATA);smoke.context.watchSmoke();
 smoke.timers.find(timer=>timer.type==='interval').fn();assert.equal(smoke.quits(),1);assert.equal(JSON.parse(fs.readFileSync(smoke.env.CLAUDIO_DESKTOP_REPORT)).ok,false);
});
test('测试超时走正常退出且写入失败报告，不绕过托盘清理',()=>{
 const h=harness({smoke:true});h.context.watchSmoke();h.timers.find(timer=>timer.type==='timeout').fn();assert.equal(h.quits(),1);assert.match(JSON.parse(fs.readFileSync(h.env.CLAUDIO_DESKTOP_REPORT)).error,/超时/);assert.doesNotMatch(source,/app\.exit\(/);
});
test('重复启动未取得单实例锁就直接退出',()=>{
 const h=harness({lock:false});assert.equal(h.quits(),1);assert.ok(h.handlers.has('before-quit'));
});
