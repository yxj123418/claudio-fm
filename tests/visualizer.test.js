import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {PARTICLE_COUNT,createParticleSeeds,effectBounds,frequencyBands,smoothEnergy} from '../pwa/visualizer-core.js';
import {PHOTO_VERT,PHOTO_FRAG,PARTICLE_VERT,PARTICLE_FRAG} from '../pwa/stardust-shaders.js';
const read = file => fs.readFileSync(new URL('../'+file,import.meta.url),'utf8');
test('唯一星尘效果采用固定的 26000 个 GPU 粒子，两次初始化完全一致',()=>{
 assert.equal(PARTICLE_COUNT,26000);const seeds=createParticleSeeds();assert.equal(seeds.length,104000);assert.deepEqual(seeds,createParticleSeeds());
 for(let i=0;i<seeds.length;i+=4){assert.ok(seeds[i]>=0&&seeds[i]<=Math.PI*2);for(let j=1;j<4;j++)assert.ok(seeds[i+j]>=0&&seeds[i+j]<=1)}
 assert.notDeepEqual(Array.from(seeds.slice(0,4)),Array.from(seeds.slice(4,8)));
});
test('动效区域避开时钟，保留全幅并延伸到字幕底部',()=>{
 assert.deepEqual(effectBounds({top:50,width:420,height:350},{bottom:182}),{width:420,height:350,top:140,bottom:350,effectHeight:210});
 const small=effectBounds({top:0,width:1,height:1},{bottom:800});assert.equal(small.top,0);assert.equal(small.effectHeight,1);
});
test('真实低、中、高音区分正确，静音没有模拟频谱',()=>{
 const data=new Uint8Array(1024);assert.deepEqual(frequencyBands(data,48000,2048),{bass:0,mid:0,treble:0});
 for(const [bin,key]of [[4,'bass'],[40,'mid'],[200,'treble']]){data.fill(0);data[bin]=255;const e=frequencyBands(data,48000,2048);assert.ok(e[key]>0);assert.ok(Object.entries(e).filter(([k])=>k!==key).every(([,v])=>v===0))}
});
test('能量上升快、回落平滑，长时间暂停可归零',()=>{
 assert.ok(smoothEnergy(0,1,1/30)>1-smoothEnergy(1,0,1/30));let e=1;for(let i=0;i<150;i++)e=smoothEnergy(e,0,1/30);assert.equal(e,0);
});
test('只运行独立三维舞台后端，保留单一相册入口',()=>{
 const renderer=read('pwa/audio-visualizer.js'),html=read('pwa/index.html');
 assert.match(renderer,/webgl-depth-stage/);assert.match(renderer,/stage-shaders/);assert.match(renderer,/gl[.]TRIANGLES/);assert.doesNotMatch(renderer,/orbit-scene|orbit-shaders/);
 assert.doesNotMatch(renderer,/stardust-shaders|THREE|createOscillator/);
 assert.doesNotMatch(html,/visualizer-mode|visualizer-choice/);assert.equal((html.match(/id="music-terrain"/g)||[]).length,1);
});
test('只接入真实播放器，不带入演示合成器、上传和测试面板',()=>{
 const app=read('pwa/radio-runtime.js'),renderer=read('pwa/audio-visualizer.js'),html=read('pwa/index.html');
 assert.match(app,/MusicVisualizer/);assert.doesNotMatch(app,/MusicTerrain|MusicScore/);
 assert.doesNotMatch(renderer,/createOscillator|demoTimer|playKick|setInterval/);
 assert.doesNotMatch(html,/btn-demo|file-input|mode-card|stage-wrap/);
 assert.match(renderer,/createMediaElementSource\(this.audio\)/);assert.match(renderer,/webglcontextrestored/);
 assert.match(renderer,/prefers-reduced-motion/);
});
