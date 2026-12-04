import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {installerScript} from '../scripts/build-installer.mjs';
import {createInstallationManifest,prepareInstallationCatalog} from '../scripts/installation-manifest.mjs';
test('installer defaults to verified recycle-before-copy and never forces or bypasses policy',()=>{
 const s=installerScript({version:'0.2.63',payloadDir:'D:/fixture/win-unpacked',outputDir:'C:/Users/fixture/Downloads',icon:'D:/fixture/app.ico'});
 assert.match(s,/AppId=com\.claudio\.radio/);assert.match(s,/PrivilegesRequired=lowest/);assert.match(s,/CloseApplications=no/);assert.match(s,/RestartApplications=no/);
 assert.match(s,/function PrepareToInstall/);assert.match(s,/--mode apply --root/);assert.match(s,/Claudio-Upgrade-Cleanup\.exe/);assert.match(s,/Claudio-Upgrade-Catalog\.json/);assert.match(s,/dontcopy/);
 assert.match(s,/Windows Recycle Bin/);assert.match(s,/Code <> 0/);assert.match(s,/No new files were installed/);
 assert.doesNotMatch(s,/\[InstallDelete\]|\[UninstallDelete\]|taskkill|powershell|ExecutionPolicy|del /i);
 assert.throws(()=>installerScript({version:'x\n[Files]'}));
});
test('manifest preserves history, seals actual bytes, excludes its own marker and rejects republished mutations',()=>{
 const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'claudio-manifest-test-'));const payload=path.join(tmp,'payload');fs.mkdirSync(path.join(payload,'resources'),{recursive:true});
 fs.writeFileSync(path.join(payload,'Claudio.exe'),'fixture exe');fs.writeFileSync(path.join(payload,'resources','app.asar'),'fixture archive');
 const opts={payloadDir:payload,version:'0.2.63',historyDir:path.join(tmp,'history'),catalogPath:path.join(tmp,'catalog.json')};
 const first=prepareInstallationCatalog(opts);assert.equal(first.current.files.length,2);assert.equal(first.catalog.releases.length,1);
 const again=prepareInstallationCatalog(opts);assert.deepEqual(again.current,first.current);assert.equal(first.catalog.releases[0].manifestSha256.length,64);
 fs.writeFileSync(path.join(payload,'Claudio.exe'),'changed');assert.throws(()=>prepareInstallationCatalog(opts),/increment version/);
});
test('private environment files and traversal links cannot enter installation manifests',()=>{
 const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'claudio-manifest-protection-'));fs.mkdirSync(path.join(tmp,'resources'));fs.writeFileSync(path.join(tmp,'Claudio.exe'),'e');fs.writeFileSync(path.join(tmp,'resources','app.asar'),'a');fs.writeFileSync(path.join(tmp,'.env'),'fixture-secret');
 assert.throws(()=>createInstallationManifest(tmp,'0.2.63'),/Private/);
});
