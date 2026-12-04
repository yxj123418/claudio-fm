import test from 'node:test';import assert from 'node:assert/strict';import {spectrumLevels} from '../pwa/edge-hud.js';
test('HUD 频谱：静音与无音频输入都是零，不自造节拍',()=>{assert.ok(spectrumLevels(new Uint8Array(1024),48000,2048).every(x=>x===0));assert.ok(spectrumLevels(null,48000,2048).every(x=>x===0));assert.ok(spectrumLevels(new Uint8Array(10),0,0).every(x=>x===0))});
test('HUD 频谱：实测低频与高频峰值落在不同频段',()=>{const data=new Uint8Array(1024);data[4]=255;const low=spectrumLevels(data,48000,2048);data.fill(0);data[300]=255;const high=spectrumLevels(data,48000,2048);assert.equal(low.length,32);assert.ok(low.indexOf(Math.max(...low))<high.indexOf(Math.max(...high)));assert.ok(high.every(x=>x>=0&&x<=1))});
test('HUD 频谱：满幅真实数据不会越界或生成 NaN',()=>{const values=spectrumLevels(new Uint8Array(1024).fill(255),44100,2048);assert.ok(values.every(x=>x===1))});


test("旧前端源码已下线，新入口不依赖回收文件",async()=>{
 const fs=await import("node:fs");
 for(const name of ["app.js","styles.css","settings.css","settings.js","library-settings.js","score.js","score-core.js","spectrum.js"])assert.equal(fs.existsSync(new URL("../pwa/"+name,import.meta.url)),false,name);
 for(const name of ["index.html","radio-runtime.js","settings-controller.js","library-controller.js","edge-hud.js","edge-hud.css","edge-tokens.css"])assert.ok(fs.existsSync(new URL("../pwa/"+name,import.meta.url)),name);
});
