import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
const require = createRequire(import.meta.url);
const {parseEnv, configSummary, safeError, checkAiTools} = require('../support/claudio-user-diagnostic.cjs');
const toolCall = echo => ({id:'probe-1', type:'function', function:{name:'claudio_diagnostic_probe', arguments:JSON.stringify({echo})}});

test('diagnostic exports metadata without credentials or custom endpoint addresses', () => {
  const secret = 'fixture-secret-must-not-appear';
  const env = parseEnv('\uFEFF# fixture\nDEEPSEEK_CHANNEL=custom\nDEEPSEEK_CUSTOM_API_KEY="'+secret+'"\nDEEPSEEK_CUSTOM_API_BASE=https://private-host.invalid/v1?secret='+secret+'\nDEEPSEEK_CUSTOM_MODEL=test-model\nNCM_COOKIE=MUSIC_U='+secret+'\nFISH_API_KEY='+secret+'\nFISH_PROXY_URL=http://name:'+secret+'@proxy.invalid:8080\n');
  const summary = configSummary(env);
  assert.equal(summary.hasAiKey,true);
  assert.equal(summary.hasMusicLogin,true);
  assert.equal(summary.hasSpeechProxy,true);
  assert.equal(summary.aiEndpointKind,'custom');
  assert.doesNotMatch(JSON.stringify(summary), new RegExp(secret+'|private-host|proxy.invalid|MUSIC_U'));
});
test('diagnostic errors preserve only allowlisted codes and HTTP status', () => {
  assert.deepEqual(safeError(Object.assign(new Error('HTTP 401 credential=fixture-secret'),{code:'ai_http_error'})),{code:'ai_http_error',httpStatus:401});
  assert.deepEqual(safeError(Object.assign(new Error('private error'),{code:'fixture-secret'})),{code:'diagnostic_failed'});
  assert.deepEqual(safeError(Object.assign(new Error('private host'),{cause:{code:'ENOTFOUND'}})),{code:'ENOTFOUND'});
});
test('a successful ordinary text response is NOT accepted as tool support', async () => {
  let calls = 0;
  const result = await checkAiTools(async()=>{calls++;return {content:'{"say":"连接正常"}'};},'probe-nonce');
  assert.equal(calls,1);
  assert.equal(result.status,'failed');
  assert.equal(result.stage,'tool_call');
  assert.equal(result.code,'probe_tool_missing');
});
test('real tool request and matching tool-result round trip are both required', async () => {
  const requests = [];
  const result = await checkAiTools(async p=>{requests.push(p);return requests.length===1?{content:null,tool_calls:[toolCall('probe-nonce')]}:{content:'{"ok":true,"echo":"probe-nonce"}'};},'probe-nonce');
  assert.equal(result.status,'passed');
  assert.equal(requests.length,2);
  assert.equal(requests[0].toolChoice,'auto');
  assert.equal(requests[1].toolChoice,'none');
  assert.equal(requests[1].messages.at(-1).role,'tool');
  assert.equal(requests[1].messages.at(-1).tool_call_id,'probe-1');
  assert.equal(requests[0].tools[0].function.name,'claudio_diagnostic_probe');
});
test('wrong arguments and unsupported tool-result messages cannot produce green diagnostics', async () => {
  let calls = 0;
  const invalid = await checkAiTools(async()=>{calls++;return {tool_calls:[toolCall('wrong')]};},'nonce');
  assert.equal(invalid.code,'probe_tool_invalid');assert.equal(calls,1);
  calls=0;
  const unsupported = await checkAiTools(async()=>{if(++calls===1)return {tool_calls:[toolCall('nonce')]};throw Object.assign(new Error('HTTP 400 secret'),{code:'ai_http_error'});},'nonce');
  assert.equal(unsupported.status,'failed');assert.equal(unsupported.stage,'tool_result_roundtrip');assert.equal(unsupported.httpStatus,400);
  assert.doesNotMatch(JSON.stringify(unsupported),/secret/);
});

test('reachability uses no credential, query or private path and does not claim authentication', async () => {
  const {checkReachability} = require('../support/claudio-user-diagnostic.cjs');
  let observed;
  const result = await checkReachability('https://custom.invalid/private?key=fixture-secret', async (url, options) => {
    observed = {url, options};
    return new Response(null,{status:401});
  });
  assert.equal(observed.url,'https://custom.invalid/');
  assert.equal(observed.options.method,'HEAD');
  assert.equal(observed.options.headers,undefined);
  assert.equal(result.status,'reachable');
  assert.equal(result.provesAuthentication,false);
  assert.equal(result.httpStatus,401);
});
test('network timeout is actionable without leaking the underlying message', async () => {
  const {checkReachability} = require('../support/claudio-user-diagnostic.cjs');
  const result = await checkReachability('https://custom.invalid', async()=>{throw Object.assign(new Error('private-address'),{name:'TimeoutError'});});
  assert.deepEqual(result,{status:'failed',code:'timeout'});
});
