'use strict';
// Runs with the installed Electron runtime. Never edits the installed app or its user profile.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {pathToFileURL} = require('node:url');
const {randomBytes} = require('node:crypto');

function parseEnv(text = '') {
  const result = Object.create(null);
  for (const raw of text.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const line = raw.trim(), at = line.indexOf('=');
    if (!line || line.startsWith('#') || at <= 0) continue;
    result[line.slice(0, at).trim()] = line.slice(at + 1).trim().replace(/^['"]|['"]$/g, '');
  }
  return result;
}
function endpointKind(value) {
  try {
    const u = new URL(value);
    if (!['http:', 'https:'].includes(u.protocol)) return 'invalid';
    if (['localhost', '127.0.0.1', '[::1]'].includes(u.hostname)) return 'local';
    return u.origin === 'https://api.deepseek.com' ? 'official' : 'custom';
  } catch { return value ? 'invalid' : 'unset'; }
}
function configSummary(env) {
  const channel = env.DEEPSEEK_CHANNEL === 'custom' || (!env.DEEPSEEK_CHANNEL && env.DEEPSEEK_API_BASE && endpointKind(env.DEEPSEEK_API_BASE) !== 'official') ? 'custom' : 'official';
  const prefix = channel === 'custom' ? 'DEEPSEEK_CUSTOM_' : 'DEEPSEEK_OFFICIAL_';
  const key = env[prefix + 'API_KEY'] ?? env.DEEPSEEK_API_KEY;
  const base = env[prefix + 'API_BASE'] || env.DEEPSEEK_API_BASE || (channel === 'official' ? 'https://api.deepseek.com' : '');
  return {channel, hasAiKey: Boolean(key), hasModel: Boolean(env[prefix + 'MODEL'] || env.DEEPSEEK_MODEL || channel === 'official'), aiEndpointKind: channel === 'official' ? 'official' : endpointKind(base), hasMusicLogin: Boolean(env.NCM_COOKIE), hasSpeechKey: Boolean(env.FISH_API_KEY), hasSpeechProxy: Boolean(env.FISH_PROXY_URL), speechProxyKind: env.FISH_PROXY_URL ? endpointKind(env.FISH_PROXY_URL) : 'unset'};
}
const codes = new Set(['ai_not_configured', 'ai_network_error', 'ai_request_cancelled', 'ai_http_error', 'probe_tool_missing', 'probe_tool_invalid', 'probe_roundtrip_invalid', 'unavailable', 'login_expired', 'rate_limited', 'permission_denied', 'diagnostic_failed', 'ENOTFOUND', 'EAI_AGAIN', 'ETIMEDOUT', 'ECONNRESET', 'ECONNREFUSED', 'CERT_HAS_EXPIRED', 'UNABLE_TO_VERIFY_LEAF_SIGNATURE', 'ERR_MODULE_NOT_FOUND', 'ENOENT', 'EACCES', 'EPERM', 'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_SOCKET', 'speech_proxy_unavailable', 'speech_network_unavailable', 'timeout', 'cancelled']);
function safeError(error) {
  const code = error?.name === 'TimeoutError' ? 'timeout' : error?.name === 'AbortError' ? 'cancelled' : codes.has(error?.code) ? error.code : codes.has(error?.cause?.code) ? error.cause.code : 'diagnostic_failed';
  const http = Number(error?.status) || Number(String(error?.message || '').match(/HTTP\s+(\d{3})/)?.[1]);
  return {code, ...(http >= 100 && http <= 599 ? {httpStatus:http} : {})};
}
async function checkAiTools(requestTurn, nonce = randomBytes(8).toString('hex')) {
  const tool = {type:'function', function:{name:'claudio_diagnostic_probe', description:'A harmless diagnostic echo; changes no application state.', parameters:{type:'object', properties:{echo:{type:'string'}}, required:['echo'], additionalProperties:false}}};
  const messages = [{role:'system', content:'This is a connection diagnostic, not a music request. Call claudio_diagnostic_probe exactly once with the echo value provided by the user. After its successful tool result, return only JSON with ok:true and the same echo. Do not call any other tool.'}, {role:'user', content:nonce}];
  let stage = 'authentication_and_stream';
  try {
    const first = await requestTurn({messages, tools:[tool], toolChoice:'auto', timeoutMs:12000});
    stage = 'tool_call';
    const calls = first.tool_calls || [];
    if (calls.length !== 1 || calls[0].function?.name !== tool.function.name) throw Object.assign(new Error(), {code:'probe_tool_missing'});
    let args;
    try { args = JSON.parse(calls[0].function.arguments); } catch { throw Object.assign(new Error(), {code:'probe_tool_invalid'}); }
    if (!calls[0].id || args?.echo !== nonce) throw Object.assign(new Error(), {code:'probe_tool_invalid'});
    stage = 'tool_result_roundtrip';
    const final = await requestTurn({messages:[...messages, {role:'assistant', content:first.content || null, tool_calls:calls}, {role:'tool', tool_call_id:calls[0].id, content:JSON.stringify({ok:true, echo:nonce})}], tools:[tool], toolChoice:'none', timeoutMs:12000});
    let answer;
    try { answer = JSON.parse(String(final.content || '').trim().replace(/^```(?:json)?\s*|\s*```$/g, '')); } catch { throw Object.assign(new Error(), {code:'probe_roundtrip_invalid'}); }
    if (final.tool_calls?.length || answer?.ok !== true || answer.echo !== nonce) throw Object.assign(new Error(), {code:'probe_roundtrip_invalid'});
    return {status:'passed', authenticationAndStream:true, toolCall:true, toolResultRoundtrip:true};
  } catch (error) { return {status:'failed', stage, ...safeError(error)}; }
}
async function checkReachability(base, fetchImpl = fetch) {
  try {
    const u = new URL(base);
    if (!['http:', 'https:'].includes(u.protocol) || u.username || u.password) return {status:'not_tested', reason:'invalid_endpoint'};
    // No authentication, query string or custom path is sent; an HTTP error still proves transport reachability, not API usability.
    const response = await fetchImpl(u.origin + '/', {method:'HEAD', redirect:'manual', signal:AbortSignal.timeout(8000)});
    await response.body?.cancel();
    return {status:'reachable', httpStatus:response.status, provesAuthentication:false};
  } catch (error) { return {status:'failed', ...safeError(error)}; }
}
async function main() {
  const output = process.env.CLAUDIO_DIAGNOSTIC_REPORT || path.resolve('Claudio-diagnostic-report-' + Date.now() + '.json');
  const fd = fs.openSync(output, 'wx');
  const useAi = process.env.CLAUDIO_DIAGNOSTIC_AI === '1';
  const report = {schemaVersion:1, timestamp:new Date().toISOString(), privacy:{credentialsIncluded:false, chatHistoryRead:false, userProfileModified:false, paidAiTestRequested:useAi}, runtime:{platform:process.platform, arch:process.arch, electron:process.versions.electron || null, node:process.versions.node}, checks:{}};
  let server;
  const originalTemp = os.tmpdir();
  const isolated = fs.mkdtempSync(path.join(originalTemp, 'claudio-user-diagnostic-'));
  report.isolation = {freshConfig:true, freshMusicCache:true};
  try {
    const userFile = path.join(process.env.APPDATA || path.join(os.homedir(),'AppData','Roaming'), 'Claudio', 'radio', '.env');
    const saved = fs.existsSync(userFile) ? parseEnv(fs.readFileSync(userFile, 'utf8')) : Object.create(null);
    report.configuration = {fileExists:fs.existsSync(userFile), ...configSummary(saved), environmentOverrideNames:Object.keys(process.env).filter(k=>/^(DEEPSEEK_|NCM_|FISH_|CLAUDIO_)/.test(k) && !/^CLAUDIO_DIAGNOSTIC_/.test(k)), proxyEnvironmentPresent:['HTTP_PROXY','HTTPS_PROXY','ALL_PROXY','NODE_USE_ENV_PROXY'].some(k=>Boolean(process.env[k]))};
    const archive = path.join(path.dirname(process.execPath), 'resources', 'app.asar');
    const packedPackage = JSON.parse(fs.readFileSync(path.join(archive, 'package.json'), 'utf8'));
    report.installed = {version:/^\d+\.\d+\.\d+(?:[-+][\w.-]+)?$/.test(packedPackage.version) ? packedPackage.version : 'unknown', archiveSha256:require('node:crypto').createHash('sha256').update(require('original-fs').readFileSync(archive)).digest('hex')};
    for (const key of Object.keys(process.env)) if (/^(CLAUDIO_|DEEPSEEK_|FISH_|NCM_|MUSIC_|STATE_DB_PATH$|TTS_CACHE_DIR$)/.test(key)) delete process.env[key];
    const tmp = path.join(isolated, 'temp'); fs.mkdirSync(tmp);
    Object.assign(process.env, {CLAUDIO_DATA_DIR:isolated, CLAUDIO_ENV_PATH:path.join(isolated,'absent.env'), STATE_DB_PATH:path.join(isolated,'state.json'), TEMP:tmp, TMP:tmp});
    process.chdir(isolated);
    const load = relative => import(pathToFileURL(path.join(archive, relative)).href);
    const {config} = await load('server/config.js');
    report.checks.isolation = {status:!config.ncm.cookie && !config.deepseek.apiKey ? 'passed' : 'failed', cacheEntriesBefore:fs.readdirSync(tmp).length};
    if (report.checks.isolation.status !== 'passed') throw new Error('isolation_failed');
    const {createAiSettings} = await load('server/ai-channels.js');
    const activeAi = createAiSettings(saved);
    report.checks.aiNetwork = await checkReachability(activeAi.apiBase);
    report.checks.speechDirectNetwork = await checkReachability(saved.FISH_API_BASE || 'https://api.fish.audio');
    const {createSpeechTransport} = await load('server/speech-transport.js');
    const speechTransport = createSpeechTransport({getSettings:()=>({proxyUrl:saved.FISH_PROXY_URL || ''})});
    try { report.checks.speechConfiguredNetwork = await checkReachability(saved.FISH_API_BASE || 'https://api.fish.audio', (...args)=>speechTransport.fetch(...args)); }
    finally { await speechTransport.close(); }
    try {
      const {searchTracks} = await load('server/adapters/ncm.js');
      const {createServer} = await load('server/index.js');
      server = createServer(); await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
      const tracks = await searchTracks('夜的钢琴曲', 1);
      report.checks.musicSearch = {status:tracks.length ? 'passed' : 'failed', returnedTracks:tracks.length};
      if (tracks.length) {
        const audio = await fetch('http://127.0.0.1:' + server.address().port + tracks[0].url, {headers:{Range:'bytes=0-4095'}, signal:AbortSignal.timeout(20000)});
        const bytes = (await audio.arrayBuffer()).byteLength;
        report.checks.musicAudio = {status:audio.ok && bytes > 100 && /^audio\//.test(audio.headers.get('content-type') || '') ? 'passed' : 'failed', httpStatus:audio.status, bytes};
      }
    } catch (error) { report.checks.music = {status:'failed', ...safeError(error)}; }
    if (useAi) {
      Object.assign(config.deepseek, activeAi);
      const {requestToolTurn} = await load('server/deepseek.js');
      report.checks.aiTools = await checkAiTools(requestToolTurn);
    } else report.checks.aiTools = {status:'not_tested', reason:'requires_user_consent_for_api_usage'};
    report.limitations = ['A reachable endpoint does not prove valid credentials, quota or tool support.', 'Anonymous public-song playback does not prove account-specific or paid-song permissions.', 'This diagnostic does not test Fish synthesis or collect its API key.', 'A local pass is not verification of a different user computer.'];
  } catch (error) { report.checks.diagnostic = {status:'failed', ...safeError(error)}; }
  finally {
    if (server) { server.closeAllConnections(); await new Promise(resolve=>server.close(resolve)); }
    fs.writeSync(fd, JSON.stringify(report,null,2)); fs.closeSync(fd);
  }
  return report;
}
module.exports = {parseEnv, endpointKind, configSummary, safeError, checkAiTools, checkReachability, main};
if (require.main === module) main().then(()=>process.exit(0), ()=>process.exit(1));


