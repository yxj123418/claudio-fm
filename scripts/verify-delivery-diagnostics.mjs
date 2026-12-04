import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import {spawn} from 'node:child_process';
const root = path.resolve(import.meta.dirname, '..');
const exe = process.argv[2] || path.join(process.env.LOCALAPPDATA, 'Programs', 'Claudio', 'Claudio.exe');
const helper = path.join(root, 'support', 'claudio-user-diagnostic.cjs');
const output = fs.mkdtempSync(path.join(os.tmpdir(), 'claudio-diagnostic-e2e-'));
let mode = 'text-only', requests = 0;
const fixture = http.createServer(async (req,res)=>{
  if (req.method === 'HEAD') { res.writeHead(204); res.end(); return; }
  let body = ''; for await (const chunk of req) body += chunk;
  if (req.url !== '/v1/chat/completions') { res.writeHead(404); res.end(); return; }
  assert.equal(req.headers.authorization, 'Bearer fixture-only-never-a-real-key');
  requests++;
  const request = JSON.parse(body);
  let delta, reason = 'stop';
  if (mode === 'text-only') delta = {content:'{"say":"连接正常"}'};
  else if (!request.messages.some(m=>m.role === 'tool')) {
    const echo = request.messages.at(-1).content;
    delta = {tool_calls:[{index:0, id:'fixture-call', type:'function', function:{name:'claudio_diagnostic_probe', arguments:JSON.stringify({echo})}}]};
    reason = 'tool_calls';
  } else {
    const tool = JSON.parse(request.messages.at(-1).content);
    delta = {content:JSON.stringify({ok:true, echo:tool.echo})};
  }
  res.writeHead(200, {'Content-Type':'text/event-stream'});
  res.end('data: '+JSON.stringify({choices:[{delta,finish_reason:reason}]})+'\n\ndata: [DONE]\n\n');
});
await new Promise(resolve=>fixture.listen(0,'127.0.0.1',resolve));
try {
  for (mode of ['text-only','tools']) {
    requests=0;
    const appdata = path.join(output,mode,'AppData');
    const profile = path.join(appdata,'Claudio','radio');fs.mkdirSync(profile,{recursive:true});
    const base = 'http://127.0.0.1:'+fixture.address().port;
    fs.writeFileSync(path.join(profile,'.env'),'DEEPSEEK_CHANNEL=custom\nDEEPSEEK_CUSTOM_API_BASE='+base+'/v1\nDEEPSEEK_CUSTOM_MODEL=fixture-model\nDEEPSEEK_CUSTOM_API_KEY=fixture-only-never-a-real-key\nFISH_API_BASE='+base+'\n');
    const reportPath = path.join(output,mode,'report.json');
    const env = {...process.env, APPDATA:appdata, ELECTRON_RUN_AS_NODE:'1', NODE_OPTIONS:'', CLAUDIO_DIAGNOSTIC_REPORT:reportPath, CLAUDIO_DIAGNOSTIC_AI:'1'};
    await new Promise((resolve,reject)=>{
      const child=spawn(exe,[helper],{env,windowsHide:true,stdio:'ignore'});
      child.on('error',reject);child.on('exit',code=>code === 0 ? resolve() : reject(new Error('diagnostic process exit '+code)));
    });
    const report = JSON.parse(fs.readFileSync(reportPath,'utf8'));
    assert.equal(report.configuration.channel,'custom');
    assert.equal(report.privacy.paidAiTestRequested,true);
    assert.doesNotMatch(JSON.stringify(report),/fixture-only-never-a-real-key/);
    if (mode === 'text-only') { assert.equal(requests,1);assert.equal(report.checks.aiTools.code,'probe_tool_missing');assert.equal(report.checks.aiTools.status,'failed'); }
    else { assert.equal(requests,2);assert.equal(report.checks.aiTools.status,'passed'); }
    console.log(JSON.stringify({mode,requests,result:report.checks.aiTools,reportPath}));
  }
} finally { fixture.closeAllConnections();await new Promise(resolve=>fixture.close(resolve)); }
console.log('PASS: installed-runtime diagnostics detect text-only false positives and verify genuine tool round trips.');
