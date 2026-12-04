import {mockIntentFetch} from './helpers/intent-fixture.js';
import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'claudio-natural-music-'));process.env.CLAUDIO_DATA_DIR=dir;process.env.CLAUDIO_ENV_PATH=path.join(dir,'.env');process.env.STATE_DB_PATH=path.join(dir,'state.json');
const {handleChatIntent}=await import('../server/router.js');const {config}=await import('../server/config.js');const {state,StateStore}=await import('../server/state.js');const {ncmClient}=await import('../server/ncm-service.js');
test.beforeEach(()=>{state.data=new StateStore(path.join(dir,'fresh')).data;config.music.provider='netease';config.ncm.cookie='fixture-login-only';Object.assign(config.deepseek,{apiKey:'native-fixture',channel:'custom',apiBase:'http://native.fixture/v1'});config.fish.apiKey='';config.weather.apiKey='';config.feishu.appId='';state.setNowPlaying({id:'local:old.wav',title:'原歌曲',artist:'原歌手',url:'/music/old.wav',source:'local'});state.setQueue([])});
for(const message of ['来一首红玫瑰吧','我想听红玫瑰啊'])test('自然说法直接执行网易云点歌：'+message,async t=>{
 let searched=false;t.mock.method(ncmClient,'request',async(name,params)=>{if(name==='cloudsearch'){searched=true;assert.equal(params.keywords,'红玫瑰');assert.equal(params.cookie,'fixture-login-only');return{result:{songs:[{id:999123,name:'红玫瑰',ar:[{name:'陈奕迅'}],dt:235000}]}}}if(name==='song_url_v1')return{data:[{url:'https://m1.music.126.net/fixture.mp3',code:200}]};return{}});
 mockIntentFetch(t,async()=>new Response('ID3fixture',{headers:{'Content-Type':'audio/mpeg'}}));const result=await handleChatIntent(message);assert.equal(result.route,'agent');assert.equal(result.nowPlaying.title,'红玫瑰');assert.ok(searched);
});
test('用户询问音源由统一Agent读取注入的运行状态',async t=>{mockIntentFetch(t,async()=>Response.json({choices:[{message:{content:JSON.stringify({say:'内置网易云，登录凭据已保存。'})}}]}));const result=await handleChatIntent('现在用的是网易渠道吗？');assert.equal(result.route,'agent');assert.match(result.message.text,/内置网易云/);assert.match(result.message.text,/登录凭据已保存/)});

const {parseMusicRequest}=await import('../server/music-intent.js');const {matchesRequestedTrack}=await import('../server/track-match.js');const {assembleContextWindow}=await import('../server/context.js');
test('口语、书名号和歌手所属关系都能解析，否定和聊天不误触发',()=>{
 for(const text of ['来首红玫瑰吧','请帮我播放红玫瑰','我想听《红玫瑰》','帮我放一下《红玫瑰》'])assert.equal(parseMusicRequest(text)?.title,'红玫瑰');
 const request=parseMusicRequest('我想听陈奕迅的《红玫瑰》');assert.equal(request.title,'红玫瑰');assert.equal(request.artist,'陈奕迅');
 assert.ok(matchesRequestedTrack({title:'红玫瑰',artist:'陈奕迅'},parseMusicRequest('播放陈奕迅的红玫瑰')));
 for(const text of ['不要播放红玫瑰','我不想听红玫瑰','听我说','今天心情不好','我想听你说几句'])assert.equal(parseMusicRequest(text),null);
});
test('没有目标歌曲时保留当前音乐，不调用 AI 随意换歌',async t=>{
 t.mock.method(ncmClient,'request',async()=>({result:{songs:[]}}));mockIntentFetch(t,async()=>Response.json({choices:[{message:{content:'{}'}}]}));
 const result=await handleChatIntent('我想听红玫瑰啊');assert.equal(result.route,'agent');assert.equal(result.musicSearch.found,false);assert.equal(result.nowPlaying.title,'原歌曲');assert.match(result.message.text,/未取得/);assert.doesNotMatch(result.message.text,/文件夹|不能联网/);
});
test('给 AI 的上下文包含真实搜索能力和登录状态，不把空曲库等同不可搜索',async()=>{
 const context=await assembleContextWindow({userInput:'今天想聊会儿'});assert.equal(context.fragments.musicService.searchSupported,true);assert.equal(context.fragments.musicService.hasNeteaseLogin,true);assert.match(context.systemPrompt,/已验证列表为空不代表搜不了歌/);assert.ok(!context.systemPrompt.includes('fixture-login-only'));
});

for (const message of ['睡觉时候不应该放点催眠的吗','放点助眠的轻音乐','换一首安静的']) test('场景选曲执行真实检索而非只聊天：'+message, async t=>{
 const searches=[];
 t.mock.method(ncmClient,'request',async(name,params)=>{
  if(name==='cloudsearch'){searches.push(params.keywords);return {result:{songs:[{id:901234,name:'夜间微风',ar:[{name:'测试钢琴家'}],dt:210000}]}};}
  if(name==='song_url_v1')return {data:[{url:'https://m1.music.126.net/sleep-fixture.mp3',code:200}]};return {};
 });
 mockIntentFetch(t,async()=>new Response('ID3fixture',{headers:{'Content-Type':'audio/mpeg'}}));
 const result=await handleChatIntent(message);
 assert.ok(searches.length>0,'必须真正搜索曲库');
 assert.equal(result.nowPlaying.title,'夜间微风');
 assert.match(result.message.text,/夜间微风/);assert.match(result.message.text,/测试钢琴家/);
});

test('歌名里包含钢琴等词仍保持精确点歌，明确书名号不触发场景模式',()=>{
 for(const text of ['播放夜的钢琴曲五 石进','播放《催眠》','播放王菲的《催眠》']){
  assert.ok(parseMusicRequest(text),text);
 }
});
