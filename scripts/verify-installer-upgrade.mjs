import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import {spawn,spawnSync} from 'node:child_process';
const project=path.resolve(import.meta.dirname,'..');
const version=JSON.parse(fs.readFileSync(path.join(project,'package.json'),'utf8')).version;
const installer=process.argv[2]||path.join(process.env.USERPROFILE,'Downloads','Claudio-'+version+'-Setup.exe');
const work=fs.mkdtempSync(path.join(project,'.repair','installer-'+version+'-'));
const finalPayload=path.join(project,'desktop-build','release-'+version,'win-unpacked');
const next=JSON.parse(fs.readFileSync(path.join(finalPayload,'.claudio-install-manifest.json'),'utf8'));
const hash=p=>crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const registry=()=>spawnSync('reg.exe',['query','HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\com.claudio.radio_is1','/s'],{encoding:'utf8',windowsHide:true}).stdout;
const beforeRegistry=registry();
const profile=path.join(process.env.APPDATA,'Claudio','radio','.env');
const beforeProfile=fs.existsSync(profile)?hash(profile):null;
function readLog(file){const b=fs.readFileSync(file);return b[0]===255&&b[1]===254?b.toString('utf16le'):b.toString('utf8');}
async function run(name,dest){
 const log=path.join(work,name+'.log');
 const exit=await new Promise((resolve,reject)=>{const child=spawn(installer,['/VERYSILENT','/SUPPRESSMSGBOXES','/NORESTART','/SP-','/CLAUDIOQA=1','/DIR='+dest,'/LOG='+log],{windowsHide:true,stdio:'ignore'});child.on('error',reject);child.on('exit',resolve);});
 const text=readLog(log);assert.equal(exit,0,'Installer failed: '+name+'\n'+text.slice(-5000));
 const match=text.match(/Verified upgrade cleanup report: ([^\r\n]+)/);assert.ok(match,'Missing verified cleanup report');
 const report=JSON.parse(fs.readFileSync(match[1].trim(),'utf8').replace(/^\uFEFF/,''));assert.equal(report.ok,true);
 for(const file of next.files){const p=path.join(dest,...file.path.split('/'));assert.ok(fs.existsSync(p),'Missing '+file.path);assert.equal(hash(p),file.sha256,'Wrong payload '+file.path);}
 assert.equal(hash(path.join(dest,'.claudio-install-manifest.json')),hash(path.join(finalPayload,'.claudio-install-manifest.json')));
 const result={name,exit,oldVersion:report.oldVersion,newVersion:report.newVersion,recycledFiles:report.recycled.reduce((n,r)=>n+r.Files,0),preservedFiles:report.preservedFiles,probe:report.probe?report.probe.Passed:null,log,cleanupReport:match[1].trim()};
 console.log(JSON.stringify(result));return result;
}
const results=[];
const fresh=path.join(work,'fresh','Claudio');fs.mkdirSync(fresh,{recursive:true});fs.writeFileSync(path.join(fresh,'personal-note.txt'),'keep-fresh-personal');
results.push(await run('fresh',fresh));assert.equal(results.at(-1).recycledFiles,0);assert.equal(fs.readFileSync(path.join(fresh,'personal-note.txt'),'utf8'),'keep-fresh-personal');
let upgrade;
for(const oldVersion of ['0.2.62','0.2.63','0.2.64']){
 const previous=path.join(project,'desktop-build',...(oldVersion==='0.2.62'?[]:['release-'+oldVersion]),'win-unpacked');
 const old=JSON.parse(fs.readFileSync(path.join(project,'desktop','upgrade-manifests',oldVersion+'.json'),'utf8'));
 upgrade=path.join(work,'upgrade-'+oldVersion,'Claudio');
 for(const file of old.files){const dest=path.join(upgrade,...file.path.split('/'));fs.mkdirSync(path.dirname(dest),{recursive:true});fs.linkSync(path.join(previous,...file.path.split('/')),dest);}
 const marker=path.join(previous,'.claudio-install-manifest.json');
 if(fs.existsSync(marker))fs.copyFileSync(marker,path.join(upgrade,'.claudio-install-manifest.json'));
 fs.writeFileSync(path.join(upgrade,'.env'),'fixture-only-never-real');fs.mkdirSync(path.join(upgrade,'user'));fs.writeFileSync(path.join(upgrade,'user','notes.txt'),'keep-personal-note');
 results.push(await run('upgrade-'+oldVersion,upgrade));assert.equal(results.at(-1).oldVersion,oldVersion);assert.equal(results.at(-1).recycledFiles,old.files.length+(fs.existsSync(marker)?1:0));
 assert.equal(fs.readFileSync(path.join(upgrade,'.env'),'utf8'),'fixture-only-never-real');assert.equal(fs.readFileSync(path.join(upgrade,'user','notes.txt'),'utf8'),'keep-personal-note');
}
results.push(await run('same-version-reinstall',upgrade));assert.equal(results.at(-1).oldVersion,version);assert.equal(results.at(-1).recycledFiles,next.files.length+1);assert.equal(fs.readFileSync(path.join(upgrade,'.env'),'utf8'),'fixture-only-never-real');
assert.equal(registry(),beforeRegistry,'QA install must not change the real uninstall registration');assert.equal(fs.existsSync(profile)?hash(profile):null,beforeProfile,'Real user profile changed');
const report={ok:true,installer,installerSha256:hash(installer),work,version:next.version,verifiedPayloadFiles:next.files.length,realProfileUnchanged:true,realUninstallRegistrationUnchanged:true,results};
fs.writeFileSync(path.join(work,'verification.json'),JSON.stringify(report,null,2));console.log('VERIFIED_INSTALLER_REPORT='+path.join(work,'verification.json'));
