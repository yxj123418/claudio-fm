import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawn,spawnSync} from 'node:child_process';
import {once} from 'node:events';
import {createInstallationManifest,manifestText,digest} from '../scripts/installation-manifest.mjs';
const base=process.env.CLAUDIO_TEST_TMP||path.join(os.tmpdir(),'claudio-upgrade-tests');fs.mkdirSync(base,{recursive:true});const root=fs.mkdtempSync(path.join(base,'run-'));
const helper=path.join(root,'Claudio-Upgrade-Cleanup.exe');
const compiler=path.join(process.env.WINDIR,'Microsoft.NET/Framework64/v4.0.30319/csc.exe');
const build=spawnSync(compiler,['/nologo','/target:winexe','/platform:x64','/out:'+helper,'/reference:System.Web.Extensions.dll','/reference:Microsoft.CSharp.dll',path.resolve('desktop/installer-upgrade/UpgradeCleanup.cs')],{windowsHide:true,encoding:'utf8'});
assert.equal(build.status,0,build.stdout+build.stderr);
function fixture(name){
 const dir=path.join(root,name),install=path.join(dir,'Claudio');fs.mkdirSync(path.join(install,'resources'),{recursive:true});
 fs.writeFileSync(path.join(install,'Claudio.exe'),'old-fixture-executable');fs.writeFileSync(path.join(install,'resources','app.asar'),'old-fixture-archive');fs.writeFileSync(path.join(install,'stale.bin'),'obsolete-fixture');
 const old=createInstallationManifest(install,'0.2.62');const oldText=manifestText(old);
 const next={...old,version:'0.2.63',files:old.files.filter(f=>f.path!=='stale.bin').map(f=>({...f,sha256:digest('new-'+f.path),size:('new-'+f.path).length}))};
 const catalog={schemaVersion:1,product:'com.claudio.radio',newVersion:'0.2.63',releases:[{...old,manifestSha256:digest(oldText)},{...next,manifestSha256:digest(manifestText(next))}]};
 const catalogPath=path.join(dir,'catalog.json');fs.writeFileSync(catalogPath,JSON.stringify(catalog));
 return {dir,install,catalogPath,oldText};
}
function run(f,mode='apply'){
 const report=path.join(f.dir,'report-'+Math.random().toString(16).slice(2)+'.json');
 const result=spawnSync(helper,['--mode',mode,'--root',f.install,'--catalog',f.catalogPath,'--report',report],{windowsHide:true,encoding:'utf8'});
 assert.equal(result.error,undefined);return {code:result.status,report:JSON.parse(fs.readFileSync(report,'utf8'))};
}
test('fresh installation plans no deletion and does not touch an unrelated existing file',()=>{
 const f=fixture('fresh');const dest=path.join(f.dir,'fresh-install');fs.mkdirSync(dest);fs.writeFileSync(path.join(dest,'personal.txt'),'keep');
 const r=run({...f,install:dest});assert.equal(r.code,0,JSON.stringify(r.report));assert.equal(r.report.plannedFiles,0);assert.deepEqual(r.report.preservedFiles,['personal.txt']);assert.equal(fs.readFileSync(path.join(dest,'personal.txt'),'utf8'),'keep');
});
test('legacy upgrade recycles every verified old payload file, preserves user data and verifies recovery',()=>{
 const f=fixture('legacy');fs.writeFileSync(path.join(f.install,'.env'),'fixture-secret');fs.mkdirSync(path.join(f.install,'user'));fs.writeFileSync(path.join(f.install,'user','notes.txt'),'keep');
 const r=run(f);assert.equal(r.code,0,JSON.stringify(r.report));assert.equal(r.report.plannedFiles,3);assert.equal(r.report.probe.Restored,true);assert.equal(r.report.recycled.reduce((n,x)=>n+x.Files,0),3);
 for(const item of r.report.recycled){assert.equal(item.Verified,true);assert.equal(fs.existsSync(item.Original),false);assert.equal(fs.existsSync(item.Payload),true);}
 assert.equal(fs.readFileSync(path.join(f.install,'.env'),'utf8'),'fixture-secret');assert.equal(fs.readFileSync(path.join(f.install,'user','notes.txt'),'utf8'),'keep');
});
test('manifested upgrade includes the old manifest and obsolete files in verified cleanup',()=>{
 const f=fixture('manifest');fs.writeFileSync(path.join(f.install,'.claudio-install-manifest.json'),f.oldText);
 const r=run(f);assert.equal(r.code,0,JSON.stringify(r.report));assert.equal(r.report.plannedFiles,4);assert.equal(fs.existsSync(path.join(f.install,'.claudio-install-manifest.json')),false);
});
test('a changed file stops all cleanup before the first recycle operation',()=>{
 const f=fixture('modified');fs.writeFileSync(path.join(f.install,'stale.bin'),'user-modified');const r=run(f);
 assert.equal(r.code,1);assert.match(r.report.error,/Modified old program/);assert.equal(r.report.recycled.length,0);assert.equal(fs.existsSync(path.join(f.install,'Claudio.exe')),true);
});
test('unknown file colliding with new payload blocks a fresh installation',()=>{
 const f=fixture('collision');const dest=path.join(f.dir,'foreign');fs.mkdirSync(dest);fs.writeFileSync(path.join(dest,'Claudio.exe'),'not-the-product');const r=run({...f,install:dest});
 assert.equal(r.code,1);assert.match(r.report.error,/unowned file/);assert.equal(fs.readFileSync(path.join(dest,'Claudio.exe'),'utf8'),'not-the-product');
});
test('directory junctions are rejected rather than traversed',()=>{
 const f=fixture('junction');const outside=path.join(f.dir,'outside');fs.mkdirSync(outside);fs.writeFileSync(path.join(outside,'valuable.txt'),'keep');fs.symlinkSync(outside,path.join(f.install,'linked'),'junction');
 const r=run(f);assert.equal(r.code,1);assert.match(r.report.error,/junction/);assert.equal(r.report.recycled.length,0);assert.equal(fs.readFileSync(path.join(outside,'valuable.txt'),'utf8'),'keep');
});
test('in-use files stop before any change, without terminating the owning process',async()=>{
 const f=fixture('locked'),file=path.join(f.install,'Claudio.exe');
 const ps=spawn('powershell.exe',['-NoProfile','-Command',`$h=[IO.File]::Open('${file}',[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::None);Write-Output READY;[Console]::ReadLine() | Out-Null;$h.Dispose()`],{windowsHide:true,stdio:['pipe','pipe','pipe']});
 await new Promise((resolve,reject)=>{ps.stdout.on('data',b=>{if(b.toString().includes('READY'))resolve();});ps.on('error',reject);ps.on('exit',code=>{if(code)reject(new Error('lock fixture failed'));});});
 try{const r=run(f);assert.equal(r.code,1);assert.equal(r.report.recycled.length,0);assert.equal(fs.existsSync(file),true);assert.equal(ps.exitCode,null);}finally{ps.stdin.end('\n');await once(ps,'exit');}
});
