import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {SpeechPlayback} from '../pwa/speech-playback.js';

test('下一首接口返回前不得播放预取音频，避免声音和歌名错配', async () => {
  const source = fs.readFileSync(new URL('../pwa/radio-runtime.js', import.meta.url), 'utf8');
  const start = source.indexOf('async function switchToNextNow(');
  const end = source.indexOf('\nasync function playTtsOnDemand', start);
  let complete;
  const response = new Promise(resolve => { complete = resolve; });
  const context = vm.createContext({
    musicAudio: { src: '/current.mp3', play: async () => {} },
    prefetchedNextTrack: { id: 'stale', url: '/stale-prefetch.mp3' },
    switchAfterTtsPending: false, nextRequest: null,
    applyMusicVolume() {}, renderNowPlaying() {}, reportListening: async () => {},
    trackStatus: { textContent: '' },
    fetch: () => response,
  });
  vm.runInContext(source.slice(start, end), context);
  const pending = context.switchToNextNow();
  assert.equal(context.musicAudio.src, '/current.mp3');
  complete({ ok: true, json: async () => ({ nowPlaying: null, queue: [], playbackRevision: 1 }) });
  await pending;
});

test('替换或主动停止 TTS 不会把旧 play Promise 的取消误报成失败', async () => {
  const source = fs.readFileSync(new URL('../pwa/radio-runtime.js', import.meta.url), 'utf8');
  const start = source.indexOf('async function playTtsOnDemand(');
  const end = source.indexOf("\nsetInterval(", start);
  const pending = [];
  const errors = [];
  const audio=Object.assign(new EventTarget(),{dataset:{},pause(){},play(){return new Promise((resolve,reject)=>pending.push({resolve,reject}))}});
  const playback=new SpeechPlayback(audio,{source:{async open(){},stop(){}}});
  const context = vm.createContext({
    ttsAudio:audio,speechPlayback:playback,
    fetch:async()=>({ok:true}),ttsOutput:{unlock:async()=>true},
    streamingAudio:{async open(){},stop(){}},speechQueue:{clear(){},finish(){}},reportAudio(){},speechTrace:null,audioReceived:false,currentSpeechQueueId:null,
    speechGeneration: 0, isTtsSpeaking: false, switchAfterTtsPending: false,
    feedback: (...args)=>errors.push(args), applyMusicVolume() {}, switchToNextNow() {},
  });
  vm.runInContext(source.slice(start,end),context);
  context.playTtsOnDemand('/first.wav');await new Promise(resolve=>setImmediate(resolve));
  context.playTtsOnDemand('/second.wav');await new Promise(resolve=>setImmediate(resolve));
  pending[0].reject(new Error('AbortError'));await new Promise(resolve=>setImmediate(resolve));
  assert.equal(errors.length,0);assert.equal(context.isTtsSpeaking,false); // No actual playing event yet; buffering must not duck music.
  playback.stop();context.isTtsSpeaking=false;
  pending[1].reject(new Error('AbortError'));await new Promise(resolve=>setImmediate(resolve));
  assert.equal(errors.length,0);
});

test('等待音频解锁期间停止播报，不得在解锁后偷偷开始播放',async()=>{
  const source=fs.readFileSync(new URL('../pwa/radio-runtime.js',import.meta.url),'utf8');
  const start=source.indexOf('async function playTtsOnDemand('),end=source.indexOf("\nsetInterval(",start);
  let unlock,plays=0;
  const audio=Object.assign(new EventTarget(),{dataset:{},pause(){},async play(){plays++}});
  const playback=new SpeechPlayback(audio,{source:{async open(){},stop(){}},unlock:()=>new Promise(resolve=>unlock=resolve)});
  const context=vm.createContext({ttsAudio:audio,speechPlayback:playback,fetch:async()=>({ok:true}),ttsOutput:{unlock:()=>new Promise(resolve=>unlock=resolve)},streamingAudio:{async open(){},stop(){}},speechQueue:{clear(){},finish(){}},reportAudio(){},speechTrace:null,audioReceived:false,currentSpeechQueueId:null,speechGeneration:0,isTtsSpeaking:false,switchAfterTtsPending:false,feedback(){throw Error('Stale speech should not report failure')},applyMusicVolume(){},switchToNextNow(){}});
  vm.runInContext(source.slice(start,end),context);
  const pending=context.playTtsOnDemand('/cancelled.wav');await new Promise(resolve=>setImmediate(resolve));playback.stop();unlock(true);await pending;
  assert.equal(plays,0);assert.equal(context.isTtsSpeaking,false);
});
