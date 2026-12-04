import {mockIntentFetch} from './helpers/intent-fixture.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'claudio-audio-regression-'));
process.env.CLAUDIO_DATA_DIR=dir;process.env.CLAUDIO_ENV_PATH=path.join(dir,'.env');
process.env.STATE_DB_PATH=path.join(dir,'state.json');process.env.MUSIC_PROVIDER='auto';
for(const key of ['DEEPSEEK_API_KEY','DEEPSEEK_OFFICIAL_API_KEY','DEEPSEEK_CUSTOM_API_KEY','FISH_API_KEY','OPENWEATHER_API_KEY','FEISHU_APP_ID','FEISHU_APP_SECRET'])process.env[key]='';
const {config,getPublicConfig}=await import('../server/config.js');
const {synthesizeSpeech}=await import('../server/tts.js');
const {computeWithDeepSeek}=await import('../server/deepseek.js');
const saved=structuredClone(config);
test.beforeEach(()=>Object.assign(config,structuredClone(saved)));

test('网易云依赖随包存在，默认不要求客户安装接口地址',()=>{
  assert.ok(require.resolve('@neteasecloudmusicapienhanced/api'));
  assert.equal(config.music.provider,'netease');
  assert.equal(getPublicConfig().ncm.bundled,true);
});

test('用户输入的 TTS 模型显示名称转换成正确 API ID',async t=>{
  config.fish.apiKey='fixture-only';config.fish.model='S2.1 PRO FREE';
  let model;
  mockIntentFetch(t,async(_url,options)=>{model=options.headers.model;return new Response(Buffer.from([73,68,51,4,0,0,0,0,0,8]),{headers:{'Content-Type':'audio/mpeg'}})});
  assert.ok(await synthesizeSpeech('模型规范化回归测试'));
  assert.equal(model,'s2.1-pro-free');
});

test('无效音频响应不能被缓存成可播放的 TTS',async t=>{
  config.fish.apiKey='fixture-only';
  mockIntentFetch(t,async()=>new Response('<html>service unavailable</html>',{headers:{'Content-Type':'text/html'}}));
  assert.equal(await synthesizeSpeech('坏音频回归测试'),null);
});

test('官方 flash 对话关闭长思考，避免聊天等不到答复',async t=>{
  config.deepseek.apiKey='fixture-only';config.deepseek.channel='official';config.deepseek.model='deepseek-flash';
  let body;
  mockIntentFetch(t,async(_url,options)=>{body=JSON.parse(options.body);return new Response(JSON.stringify({choices:[{message:{content:'{"say":"你好","play":[]}'}}]}))});
  await computeWithDeepSeek({systemPrompt:'JSON',userPrompt:'你好'});
  assert.deepEqual(body.thinking,{type:'disabled'});
});

const {ncmClient}=await import('../server/ncm-service.js');
const {searchTracks}=await import('../server/adapters/ncm.js');
const {handleChatIntent}=await import('../server/router.js');
const {transcribeSpeech}=await import('../server/tts.js');

test('TTS 默认预填 S2.1 Pro Free 的正确模型 ID',()=>{assert.equal(getPublicConfig().fish.model,'s2.1-pro-free')});

test('中文无空格点歌走内置网易云并返回同源播放地址和人声',async t=>{
  config.music.provider='netease';config.fish.apiKey='fixture';Object.assign(config.deepseek,{channel:'custom',apiBase:'http://native.fixture/v1',apiKey:'fixture'});
  t.mock.method(ncmClient,'request',async(name,params)=>{
    if(name==='cloudsearch'){assert.equal(params.keywords,'夜的钢琴曲五');return {result:{songs:[{id:149297,name:'夜的钢琴曲五',ar:[{name:'石进'}],dt:131000}]}}}
    if(name==='song_url_v1'){assert.equal(params.unblock,'false');return {data:[{url:'https://m7.music.126.net/fixture.mp3',freeTrialInfo:null}]}}
    throw new Error('Unexpected SDK call');
  });
  mockIntentFetch(t,async(url)=>{
    // Native agent emits the search call before reporting verified results.
    return new Response(Buffer.from([73,68,51,4,0,0,0,0,0,8,0,0,0,0,0,0,0]),{headers:{'Content-Type':'audio/mpeg'}});
  });
  const reply=await handleChatIntent('播放夜的钢琴曲五');
  assert.equal(reply.route,'agent');assert.equal(reply.nowPlaying.url,'/api/music/stream/ncm/149297');assert.ok(reply.message.audioUrl);
});

test('没有试听或付费权限时不伪装成完整歌曲',async t=>{
  config.music.provider='netease';
  t.mock.method(ncmClient,'request',async(name)=>name==='cloudsearch'?{result:{songs:[{id:123,name:'限制曲目',ar:[{name:'歌手'}]}]}}:{data:[{url:'https://m7.music.126.net/restricted.mp3',freeTrialInfo:{start:0,end:30}}]});
  const network=mockIntentFetch(t,()=>{throw new Error('不应播放受限音轨')});
  await assert.rejects(searchTracks('限制曲目',1),error=>error.code==='permission_denied');assert.equal(network.mock.callCount(),0);
});

test('语音识别使用已有 Fish 密钥和 WAV 音频，不依赖 Web Speech',async t=>{
  config.fish.apiKey='fixture-key';const wav=Buffer.alloc(48);wav.write('RIFF');wav.write('WAVE',8);
  mockIntentFetch(t,async(url,options)=>{assert.ok(url.endsWith('/v1/asr'));assert.equal(options.headers.Authorization,'Bearer fixture-key');assert.equal(options.body.get('audio').type,'audio/wav');return new Response(JSON.stringify({text:'播放轻音乐'}))});
  assert.equal(await transcribeSpeech(wav,{preferLocal:false}),'播放轻音乐');
});
