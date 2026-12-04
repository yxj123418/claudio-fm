import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {TtsOutput,createTtsGainPath} from '../pwa/tts-output.js';

function fixture() {
  const nodes=[],audio={volume:.75},created=new Set();
  const param=(value=1)=>({value,events:[],cancelAndHoldAtTime(time){this.events.push(['hold',time])},setTargetAtTime(value,time,duration){this.value=value;this.events.push(['target',value,time,duration])}});
  const node=kind=>{const n={kind,outputs:new Set(),connect(to){this.outputs.add(to)},disconnect(){this.outputs.clear()}};nodes.push(n);return n};
  const context={state:'running',currentTime:12,destination:node('destination'),sourceCount:0,createGain(){return Object.assign(node('gain'),{gain:param()})},createDynamicsCompressor(){return Object.assign(node('compressor'),{threshold:param(),knee:param(),ratio:param(),attack:param(),release:param()})},createMediaElementSource(element){assert.ok(!created.has(element),'must not wrap an audio element twice');created.add(element);this.sourceCount++;return Object.assign(node('source'),{mediaElement:element})}};
  return {audio,context,nodes};
}

test('TTS 默认原音量；独立增益不修改总音量，0 和总静音立即生效',async()=>{
  const {audio,context}=fixture(),out=new TtsOutput(audio,{unlockContext:async()=>context});
  out.setVolume(.6,1);assert.equal(audio.volume,.6);
  await out.unlock();assert.equal(out.gain.gain.value,1);
  out.setVolume(.6,2.5);assert.equal(out.gain.gain.value,2.5);assert.equal(audio.volume,.6);
  out.setVolume(.6,0);assert.equal(audio.volume,0);
  out.setVolume(0,2.5);assert.equal(audio.volume,0);assert.equal(out.level,2.5);
  out.setVolume(.6,2.5);assert.equal(audio.volume,.6);assert.equal(out.gain.gain.value,2.5);
});

test('TTS 真实链路为独立 Gain → 峰值压缩 → 共享输出，不重复创建媒体源',async()=>{
  const {audio,context}=fixture(),out=new TtsOutput(audio,{unlockContext:async()=>context});
  out.setVolume(.5,2);
  await Promise.all([out.unlock(),out.unlock(),out.unlock()]);await out.unlock();
  assert.equal(context.sourceCount,1);assert.equal(out.context,context);
  assert.ok(out.source.outputs.has(out.gain));assert.ok(out.gain.outputs.has(out.compressor));assert.ok(out.compressor.outputs.has(context.destination));
  assert.equal(out.gain.gain.value,2);assert.equal(out.compressor.threshold.value,0);assert.equal(out.compressor.ratio.value,20);
  assert.equal(out.compressor.knee.value,0);assert.equal(out.state,'ready');
});

test('增益平滑切换且有效范围 0—3，非数值不会使音频输出无效',async()=>{
  const {audio,context}=fixture(),out=new TtsOutput(audio,{unlockContext:async()=>context});await out.unlock();
  out.setVolume(1,8);assert.equal(out.level,3);assert.deepEqual(out.gain.gain.events.at(-1),['target',3,12,.015]);
  out.setVolume(NaN,Infinity);assert.equal(out.master,1);assert.equal(out.level,3);assert.equal(audio.volume,1);
  out.setVolume(-1,-1);assert.equal(out.level,0);assert.equal(audio.volume,0);
});

test('Web Audio 不可用时正常衰减并提示降级，而非写入超范围音量',async()=>{
  const {audio}=fixture(),states=[],out=new TtsOutput(audio,{unlockContext:async()=>null,onStateChange:state=>states.push(state)});
  out.setVolume(.8,.5);assert.equal(audio.volume,.4);
  out.setVolume(.8,3);assert.equal(audio.volume,.8);assert.equal(await out.unlock(),false);
  assert.deepEqual(states,['unavailable']);assert.equal(audio.volume,.8);
});

test('音频图构建失败直接恢复原输出，重试复用唯一媒体源',async()=>{
  const {audio,context}=fixture(),createCompressor=context.createDynamicsCompressor;
  context.createDynamicsCompressor=()=>{throw Error('temporary failure')};
  const out=new TtsOutput(audio,{unlockContext:async()=>context});out.setVolume(.4,2);
  assert.equal(await out.unlock(),false);assert.ok(out.source.outputs.has(context.destination));assert.equal(audio.volume,.4);
  context.createDynamicsCompressor=createCompressor;
  assert.equal(await out.unlock(),true);assert.equal(context.sourceCount,1);assert.equal(out.source.outputs.has(context.destination),false);assert.equal(out.gain.gain.value,2);
});

test('销毁只释放 TTS 节点，不关闭共享音乐上下文；异步解锁不会复活已销毁通道',async()=>{
  const {audio,context}=fixture(),out=new TtsOutput(audio,{unlockContext:async()=>context});await out.unlock();out.destroy();
  assert.equal(context.state,'running');assert.equal(out.source.outputs.size,0);assert.equal(out.gain.outputs.size,0);assert.equal(await out.unlock(),false);
  let resolve;const pending=new TtsOutput(audio,{unlockContext:()=>new Promise(done=>resolve=done)});const done=pending.unlock();pending.destroy();resolve(context);assert.equal(await done,false);assert.equal(context.sourceCount,1);
});

test('TTS 增益路径失败不会遗留仍输出声音的半连接节点',()=>{
  const {context,nodes}=fixture(),source={connect(){throw Error('connect failed')}};
  assert.throws(()=>createTtsGainPath(context,source),/connect failed/);
  assert.ok(nodes.filter(n=>['gain','compressor'].includes(n.kind)).every(n=>n.outputs.size===0));
});

test('老用户状态默认 100%；保存、重读独立播报音量不触及历史和记忆',async()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'claudio-tts-prefs-'));
  process.env.CLAUDIO_DATA_DIR=dir;process.env.CLAUDIO_ENV_PATH=path.join(dir,'.env');
  const {StateStore}=await import('../server/state.js');
  const file=path.join(dir,'test-state.json');fs.writeFileSync(file,JSON.stringify({prefs:{volume:.4},messages:[],agent:{tasteNotes:['喜欢爵士']}}));
  const store=new StateStore(file);assert.equal(store.getPrefs().ttsVolume,1);
  store.updatePrefs({ttsVolume:2.25});const restored=new StateStore(file);
  assert.equal(restored.getPrefs().ttsVolume,2.25);assert.equal(restored.getPrefs().volume,.4);assert.deepEqual(restored.data.agent.tasteNotes,['喜欢爵士']);assert.deepEqual(restored.data.messages,[]);
});
