import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Isolated test fixtures are never used by the application or bundled with it.
const data = fs.mkdtempSync(path.join(os.tmpdir(), 'claudio-real-services-'));
process.env.CLAUDIO_DATA_DIR = data;
process.env.CLAUDIO_ENV_PATH = path.join(data, '.env');
process.env.CLAUDIO_MODE = 'mock'; // Legacy user settings must not reactivate removed behavior.
for (const key of ['DEEPSEEK_API_KEY','FISH_API_KEY','OPENWEATHER_API_KEY','FEISHU_APP_ID','FEISHU_APP_SECRET']) process.env[key] = '';
process.env.MUSIC_SOURCE_VERSION='2';process.env.MUSIC_PROVIDER='audius';
const {config, getPublicConfig, updateRuntimeConfig} = await import('../server/config.js');
const {computeWithDeepSeek, parseBrainJson} = await import('../server/deepseek.js');
const {getWeatherContext} = await import('../server/adapters/weather.js');
const {getCalendarContext, getUpcomingEvents} = await import('../server/adapters/feishu.js');
const {getRecommendTracks} = await import('../server/adapters/ncm.js');
const {synthesizeSpeech} = await import('../server/tts.js');
const root = path.resolve(import.meta.dirname, '..');
const initial = structuredClone(config);
test.beforeEach(() => Object.assign(config, structuredClone(initial)));

test('旧模式环境变量和设置不能恢复演示分支', () => {
  assert.equal(Object.hasOwn(config, 'mode'), false);
  assert.equal(Object.hasOwn(getPublicConfig(), 'mode'), false);
  updateRuntimeConfig({mode:'mock'});
  assert.equal(Object.hasOwn(config, 'mode'), false);
  assert.doesNotMatch(fs.readFileSync(process.env.CLAUDIO_ENV_PATH, 'utf8'), /CLAUDIO_MODE/);
});

test('缺少 AI 密钥返回明确提示，不联网、不产生预设歌曲', async t => {
  const network = t.mock.method(globalThis, 'fetch', () => { throw new Error('Unexpected network request'); });
  const result = await computeWithDeepSeek({systemPrompt:'test', userPrompt:'爵士'});
  assert.equal(result.reason, 'missing_deepseek_key');
  assert.match(result.say, /尚未配置.*密钥/);
  assert.deepEqual(result.play, []);
  assert.equal(network.mock.callCount(), 0);
});

test('配置密钥后仅使用上游 AI 回复，失败不生成预设回复', async t => {
  config.deepseek.apiKey = 'test-only-not-a-real-key';
  t.mock.method(globalThis, 'fetch', async (_input, options) => {
    assert.equal(options.headers.Authorization, 'Bearer test-only-not-a-real-key');
    return new Response(JSON.stringify({choices:[{message:{content:JSON.stringify({say:'上游测试回复',play:[],reason:'upstream',segue:'direct'})}}]}));
  });
  assert.equal((await computeWithDeepSeek({systemPrompt:'test',userPrompt:'test'})).say, '上游测试回复');
});

test('AI 请求失败返回服务错误，而非模拟对话或歌曲', async t => {
  config.deepseek.apiKey = 'test-only-not-a-real-key';
  t.mock.method(globalThis, 'fetch', async () => new Response('unavailable', {status:503}));
  const result = await computeWithDeepSeek({systemPrompt:'test',userPrompt:'test'});
  assert.match(result.reason, /^deepseek_error:/);
  assert.match(result.say, /出错/);
  assert.deepEqual(result.play, []);
});

test('未配置天气和日程时返回未配置状态，不伪造温度和事件', async t => {
  const network=t.mock.method(globalThis, 'fetch', () => {throw new Error('Unexpected network request')});
  const weather=await getWeatherContext();
  assert.equal(weather.status,'unconfigured');
  assert.equal(weather.tempC,null);
  assert.equal(weather.condition,null);
  assert.deepEqual(await getCalendarContext(),{status:'unconfigured',summary:'日程服务未配置',events:[]});
  assert.deepEqual(await getUpcomingEvents(),[]);
  assert.equal(await synthesizeSpeech('配置缺失测试'),null);
  assert.equal(network.mock.callCount(),0);
});

test('天气和日程网络失败不伪造正常结果', async t => {
  config.weather.apiKey='test-only';config.feishu.appId='test-only';config.feishu.appSecret='test-only';
  t.mock.method(globalThis,'fetch',async()=>new Response('unavailable',{status:503}));
  const weather=await getWeatherContext();
  assert.equal(weather.status,'unavailable');assert.equal(weather.tempC,null);
  const calendar=await getCalendarContext();
  assert.equal(calendar.status,'unavailable');assert.deepEqual(calendar.events,[]);
});

test('真实搜索失败返回可诊断错误，旧模式变量不提供示例曲库', async t => {
  const {ncmClient}=await import('../server/ncm-service.js');
  t.mock.method(ncmClient,'request',async()=>({result:{songs:[]}}));
  await assert.rejects(getRecommendTracks(),{code:'not_found'});
});

test('发布源代码已移除演示配置、预设曲库和预设 AI 分支', () => {
  const scan = dir => {
    for(const entry of fs.readdirSync(dir,{withFileTypes:true})){
      const file=path.join(dir,entry.name);
      if(entry.isDirectory())scan(file);
      else if(file.endsWith('.js'))assert.doesNotMatch(fs.readFileSync(file,'utf8'), /MOCK_CATALOG|mockDeepSeekResponse|config\.mode\b|CLAUDIO_MODE/, file);
    }
  };
  scan(path.join(root,'server'));
  const html=fs.readFileSync(path.join(root,'pwa','index.html'),'utf8');
  assert.doesNotMatch(html, /cfg-mode|badge-mode|演示模式/);
  assert.doesNotMatch(fs.readFileSync(path.join(root,'pwa','radio-runtime.js'),'utf8'), /cfg-mode|badge-mode|data\.mode|cfg\.mode/);
});

test('无效 AI 结构不填充预设台词或播放曲目', () => {
  const result = parseBrainJson('{}');
  assert.equal(result.reason, 'deepseek_invalid_response');
  assert.deepEqual(result.play, []);
  assert.match(result.say, /内容不完整/);
});

test('缺失温度的天气响应不伪装成零度', async t => {
  config.weather.apiKey='test-only';
  t.mock.method(globalThis,'fetch',async()=>new Response(JSON.stringify({main:{},weather:[]})));
  const result=await getWeatherContext();
  assert.equal(result.status,'unavailable');assert.equal(result.tempC,null);
});
