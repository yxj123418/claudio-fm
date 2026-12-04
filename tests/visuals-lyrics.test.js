import test from 'node:test';import assert from 'node:assert/strict';
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import {parseLrc,lyricIndexAt,matchesRecording} from '../pwa/lyrics-core.js';
import {PlaybackState} from '../pwa/playback-state.js';
import {bandEnergy} from '../pwa/visualizer-core.js';
import {matchesRequestedTrack} from '../server/track-match.js';
import {getTrackLyrics} from '../server/lyrics.js';import {ncmClient} from '../server/ncm-service.js';import {config} from '../server/config.js';
test('LRC 解析多时间戳、小数、偏移与进度定位',()=>{
  const rows=parseLrc('[ar:Test]\n[offset:500]\n[00:01.25][00:03.00]同一句\n[00:02.00]第二句');
  assert.deepEqual(rows,[{time:1.75,text:'同一句'},{time:2.5,text:'第二句'},{time:3.5,text:'同一句'}]);
  assert.equal(lyricIndexAt(rows,0),-1);assert.equal(lyricIndexAt(rows,2.8),1);assert.equal(lyricIndexAt(rows,3.5),2);
});
test('拒绝不同歌手、混音版本与时长不符的歌词',()=>{
  const actual={title:'If',artist:'Bread',durationSec:155};const exact={trackName:'If',artistName:'Bread',duration:155};
  assert.ok(matchesRecording(exact,actual));assert.ok(!matchesRecording({...exact,artistName:'Cover'},actual));
  assert.ok(!matchesRecording({...exact,trackName:'If (Remix)'},actual));assert.ok(!matchesRecording({...exact,duration:160},actual));
});
test('旧播放快照不会覆盖新歌，同一修订不能换成另一音频',()=>{
  const p=new PlaybackState();const a={id:'a',url:'/a',source:'local',playbackRevision:3};
  assert.ok(p.accept(a,3).changed);assert.ok(!p.accept({id:'old',url:'/old'},2).accepted);
  assert.ok(!p.accept({...a,url:'/wrong'},3).accepted);assert.equal(p.track.url,'/a');
  assert.ok(p.accept(null,4).changed);assert.equal(p.track,null);
});
test('严格点歌不能把相关搜索、翻唱或同名上传者当作指定录音',()=>{
  assert.ok(matchesRequestedTrack({title:'If',artist:'Bread'},{query:'If Bread'}));
  assert.ok(!matchesRequestedTrack({title:'Different',artist:'Bread'},{query:'If Bread'}));
  assert.ok(!matchesRequestedTrack({title:'If',artist:'Someone'},{query:'If Bread'}));
  assert.ok(!matchesRequestedTrack({title:'If (Remix)',artist:'Bread'},{title:'If',artist:'Bread'}));
});
test('真实频谱分带：静音为零，低频不会被当作高频',()=>{
  const data=new Uint8Array(1024);assert.equal(bandEnergy(data,48000,2048,40,180),0);
  data[4]=255;assert.ok(bandEnergy(data,48000,2048,40,180)>0);assert.equal(bandEnergy(data,48000,2048,2000,10000),0);
});
test('本地歌词优先，不发联网请求，也不允许路径越界',async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'claudio-lrc-'));const before=config.paths.musicDir;config.paths.musicDir=dir;
  t.after(()=>{config.paths.musicDir=before});fs.writeFileSync(path.join(dir,'test.lrc'),'[00:00.00]本地测试');
  let fetched=false;t.mock.method(globalThis,'fetch',async()=>{fetched=true;return new Response('',{status:404})});
  const lyric=await getTrackLyrics({id:'local:test.wav',source:'local'});assert.equal(lyric.source,'local');assert.ok(!fetched);
  const bad=await getTrackLyrics({id:'local:../test.wav',source:'local'});assert.equal(bad.status,'not_found');assert.ok(!fetched);
});
test('LRCLIB 按录音匹配并缓存；缺失歌词不是纯音乐',async t=>{
  t.mock.method(ncmClient,'request',async()=>({result:{songs:[]}}));
  let calls=0;t.mock.method(globalThis,'fetch',async()=>{calls++;return Response.json({trackName:'Cache Song',artistName:'Artist',duration:100,syncedLyrics:'[00:00]Words',instrumental:false})});
  const track={id:'lyrics-cache-test',title:'Cache Song',artist:'Artist',durationSec:100};
  assert.equal((await getTrackLyrics(track)).status,'found');await getTrackLyrics(track);assert.equal(calls,1);
  t.mock.method(globalThis,'fetch',async()=>new Response('',{status:404}));const missing=await getTrackLyrics({...track,id:'lyrics-missing-test',title:'Other'});assert.equal(missing.instrumental,false);assert.equal(missing.status,'not_found');
});
