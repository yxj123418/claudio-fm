import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {SpectrumHistory,stampRing,createStreaks,sceneProjection,photoSize,renderScale,RING_COUNT,RING_SEGMENTS,STREAK_COUNT} from '../pwa/orbit-scene.js';
test('频谱环首尾闭合、镜像对称、有实际3D深度而不是DOM缩放',()=>{
 const a=new Float32Array((RING_SEGMENTS+1)*10),levels=new Float32Array(64);levels[14]=1;stampRing(a,levels,.5);
 assert.deepEqual(Array.from(a.slice(0,10)),Array.from(a.slice(-10)));
 assert.ok(a.every(Number.isFinite));assert.equal(RING_COUNT,24);assert.equal(STREAK_COUNT,1800);
 const shader=fs.readFileSync(new URL('../pwa/orbit-shaders.js',import.meta.url),'utf8');assert.match(shader,/p.z -= 7.6/);assert.match(shader,/projection/);assert.match(shader,/rotate\(p/);
});
test('对数频谱从真实FFT分离高低，静音能完全归零',()=>{
 const h=new SpectrumHistory(),data=new Uint8Array(1024);data[4]=255;
 const low=h.update(data,48000,1/30,true);assert.ok(low.slice(0,25).some(x=>x>0));assert.ok(low.slice(50).every(x=>x===0));
 for(let i=0;i<100;i++)h.update(data,48000,1/30,false);assert.ok(h.levels.every(x=>x===0));
 data.fill(0);data[300]=255;const high=h.update(data,48000,1/30,true);assert.ok(high.slice(50).some(x=>x>0));
});
test('窄窗与横竖全屏投影保持等比，4K帧缓冲有上限',()=>{
 for(const [w,h]of [[292,196],[1920,900],[900,1700],[3840,2100]]){const p=sceneProjection(w,h);assert.ok(Math.abs(p[0]/p[1]-h/w)<1e-8);const d=renderScale(w,h,2);assert.ok(w*h*d*d<=2300001);}
 assert.deepEqual(photoSize(1600,800),[1.72,.86]);assert.deepEqual(photoSize(800,1600),[.86,1.72]);
});
test('星空种子固定，照片只使用有界本地纹理，不下载或上传用户图片',()=>{
 assert.deepEqual(createStreaks(),createStreaks());assert.equal(createStreaks().length,STREAK_COUNT*4);
 const source=fs.readFileSync(new URL('../pwa/audio-visualizer.js',import.meta.url),'utf8');assert.doesNotMatch(source,/https?:|fetch\(|createOscillator/);assert.match(source,/1024\/Math.max/);assert.match(source,/image.decode/);assert.match(source,/generation!==this.photoGeneration/);assert.match(source,/deleteTexture/);
});

test('照片淡出与淡入同时发生，横竖图切换不会最后一帧突然清掉旧图',()=>{
 const source=fs.readFileSync(new URL('../pwa/audio-visualizer.js',import.meta.url),'utf8');
 assert.match(source,/drawPhoto\(this.previousPhoto,1-this.photoMix\)/);assert.doesNotMatch(source,/framingScale/);
});
