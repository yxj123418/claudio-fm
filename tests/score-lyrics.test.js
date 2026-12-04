import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'claudio-score-regression-'));process.env.CLAUDIO_DATA_DIR=temp;process.env.CLAUDIO_ENV_PATH=path.join(temp,'.env');process.env.NCM_COOKIE='';
const {getTrackLyrics}=await import('../server/lyrics.js');const {ncmClient}=await import('../server/ncm-service.js');
test('精准歌词接口未命中时自动搜索同一录音，不要求用户下载',async t=>{
 t.mock.method(ncmClient,'request',async()=>({result:{songs:[]}}));
 t.mock.method(globalThis,'fetch',async url=>String(url).includes('/api/search')?Response.json([{trackName:'Recovery Song',artistName:'Artist',duration:120,syncedLyrics:'[00:00.00]自动找回歌词'}]):new Response('',{status:404}));
 const result=await getTrackLyrics({id:'fallback-search',title:'Recovery Song',artist:'Artist',source:'audius',durationSec:120});assert.equal(result.status,'found');assert.match(result.syncedLyrics,/自动找回/);
});
test('网易云纯音乐标记不能丢失或被当成歌词缺失',async t=>{
 t.mock.method(ncmClient,'request',async()=>({nolyric:true,code:200}));t.mock.method(globalThis,'fetch',async()=>new Response('',{status:404}));
 const result=await getTrackLyrics({id:'ncm:111222333',title:'Instrumental Fixture',artist:'Artist',source:'ncm',durationSec:100});assert.equal(result.instrumental,true);
});
test('歌词界面不再把下载 LRC 当作用户操作要求',()=>{const ui=fs.readFileSync(new URL('../pwa/lyrics.js',import.meta.url),'utf8');assert.doesNotMatch(ui,/可在本地音频旁放置|下载.*[.]lrc/i)});
import {bandEnergy} from '../pwa/visualizer-core.js';
import {normalizeLyricPayload} from '../pwa/lyrics-core.js';
test('恢复的动态频谱使用真实频带能量，静音时能量为零',()=>{
 const data=new Uint8Array(2048);assert.equal(bandEnergy(data,48000,4096,40,180),0);data[9]=220;assert.ok(bandEnergy(data,48000,4096,40,180)>0);assert.equal(bandEnergy(data,48000,4096,2400,12000),0);
});
test('纯音乐提示行不伪装成逐行歌词',()=>{
 const data=normalizeLyricPayload({lrc:{lyric:'[00:00.00]作曲 : 作者\n[00:05.00]纯音乐，请欣赏'}});assert.equal(data.instrumental,true);assert.equal(data.syncedLyrics,null);
});
test('跨源回退必须匹配同一歌手、版本和时长，拒绝翻唱',async t=>{
 t.mock.method(ncmClient,'request',async()=>({result:{songs:[]}}));
 t.mock.method(globalThis,'fetch',async url=>String(url).includes('/api/search')?Response.json([{trackName:'Original Song',artistName:'Cover Singer',duration:130,syncedLyrics:'[00:01]错误歌词'},{trackName:'Original Song (Live)',artistName:'Artist',duration:130,syncedLyrics:'[00:01]错误版本'}]):new Response('',{status:404}));
 const result=await getTrackLyrics({id:'wrong-recording',title:'Original Song',artist:'Artist',source:'audius',durationSec:130});assert.equal(result.status,'not_found');assert.equal(result.syncedLyrics,null);
});
test('在线歌词故障有独立状态，不伪装成未收录',async t=>{
 t.mock.method(ncmClient,'request',async()=>{throw new Error('network')});t.mock.method(globalThis,'fetch',async()=>new Response('',{status:503}));
 const result=await getTrackLyrics({id:'offline-lyrics',title:'Offline',artist:'Artist',durationSec:100});assert.equal(result.status,'unavailable');assert.equal(result.instrumental,false);
});
test('负缓存可通过重试刷新，能自动恢复歌词',async t=>{
 t.mock.method(ncmClient,'request',async()=>({result:{songs:[]}}));let live=false;
 t.mock.method(globalThis,'fetch',async()=>live?Response.json({trackName:'Retry Song',artistName:'Artist',duration:120,syncedLyrics:'[00:01]已恢复'}):new Response('',{status:404}));
 const track={id:'retry-lyrics',title:'Retry Song',artist:'Artist',durationSec:120};assert.equal((await getTrackLyrics(track)).status,'not_found');live=true;
 assert.equal((await getTrackLyrics(track)).status,'not_found');assert.equal((await getTrackLyrics(track,{refresh:true})).status,'found');
});
test('Audius 录音可从内置网易云自动取得匹配歌词',async t=>{
 t.mock.method(globalThis,'fetch',async()=>new Response('',{status:404}));
 t.mock.method(ncmClient,'request',async name=>name==='cloudsearch'?{result:{songs:[{id:123456789,name:'Matched Song',ar:[{name:'Artist'}],dt:125000}]}}:{lrc:{lyric:'[00:00]匹配同一录音'},code:200});
 const result=await getTrackLyrics({id:'cross-source-match',title:'Matched Song',artist:'Artist',source:'audius',durationSec:125});assert.equal(result.status,'found');assert.equal(result.source,'ncm');
});

test('只启用唯一 GPU 星尘效果，发布包不含旧地形或五线谱',()=>{
 const app=fs.readFileSync(new URL('../pwa/radio-runtime.js',import.meta.url),'utf8');const html=fs.readFileSync(new URL('../pwa/index.html',import.meta.url),'utf8');const pkg=JSON.parse(fs.readFileSync(new URL('../package.json',import.meta.url),'utf8'));
 assert.match(app,/import \{MusicVisualizer\} from '\.\/audio-visualizer\.js'/);assert.doesNotMatch(app,/MusicScore|score\.js/);assert.match(html,/id="music-terrain"/);assert.doesNotMatch(html,/music-score|五线谱|流动乐谱/);assert.ok(pkg.build.files.includes('!pwa/vendor/**'));assert.doesNotMatch(app,/spectrum.js|score.js/);
});

test('新布局采用参考稿五张浮卡，保持唯一相册画布与自动歌词',()=>{
 const html=fs.readFileSync(new URL('../pwa/index.html',import.meta.url),'utf8');assert.match(html,/class="edge-pill"/);assert.match(html,/id="panel-visual"/);assert.match(html,/id="hud-clock"/);assert.match(html,/id="lyrics"/);assert.equal((html.match(/<canvas /g)||[]).length,2);assert.equal((html.match(/id="music-terrain"/g)||[]).length,1);assert.doesNotMatch(html,/idle-wave|idle-ambient/);assert.match(html,/<canvas id="burst-canvas" aria-hidden="true" hidden>/);assert.doesNotMatch(html,/score-panel|visualizer-choice/);
});
