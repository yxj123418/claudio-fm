import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as core from '../pwa/visualizer-core.js';
const zero={bass:0,mid:0,treble:0};
function motion(){assert.equal(typeof core.AudioReactiveMotion,'function','需要真实音频瞬态处理器，不能只有匀速时间动画');return new core.AudioReactiveMotion()}
const frames=(m,input,n=60,active=true)=>{let s;for(let i=0;i<n;i++)s=m.update(input,1/60,active);return s};
test('低音鼓点有明显爆发、缩放和回弹，持续单音不会凭空重复打鼓',()=>{
 const m=motion();frames(m,zero);const hit=m.update({bass:.28,mid:0,treble:0},1/60,true);
 assert.ok(hit.kick>.5);assert.ok(hit.scale>1.12);let shake=0;
 for(let i=0;i<18;i++){const s=m.update({bass:.28,mid:0,treble:0},1/60,true);shake=Math.max(shake,Math.hypot(s.shakeX,s.shakeY))}
 assert.ok(shake>2,'低音必须实际产生可见位移');const held=frames(m,{bass:.28,mid:0,treble:0},180);assert.ok(held.kick<.001);assert.equal(held.beatCount,1);
});
test('中音驱动扭转，高音驱动抖动，三频不混成同一种律动',()=>{
 const bass=motion().update({bass:.2,mid:0,treble:0},1/60,true),mid=motion().update({bass:0,mid:.2,treble:0},1/60,true),high=motion().update({bass:0,mid:0,treble:.12},1/60,true);
 assert.ok(bass.kick>.4&&bass.body===0&&bass.detail===0);assert.ok(mid.body>.4&&mid.kick===0&&mid.detail===0);assert.ok(high.detail>.4&&high.kick===0&&high.body===0);
 assert.ok(mid.twist>.05);assert.ok(high.jitter>1);assert.ok(bass.scale>mid.scale);
});
test('弱音频也有可见响应，静音和暂停不会制造假节拍',()=>{
 const m=motion();const quiet=frames(m,{bass:.045,mid:.035,treble:.02},60);assert.ok(quiet.bass>.2&&quiet.mid>.2&&quiet.treble>.1);
 const stopped=frames(m,zero,300,false);for(const key of ['bass','mid','treble','kick','body','detail','shakeX','shakeY','jitter','twist'])assert.equal(stopped[key],0,key);assert.equal(stopped.scale,1);
 const blank=frames(m,zero,120);assert.deepEqual(blank,stopped);
});
test('不同帧率保持可比的冲击包络，连续鼓点可重复触发',()=>{
 for(const fps of [30,60,120]){const m=motion();let peak=0;for(let i=0;i<fps*2;i++){const beat=(i%Math.round(fps/2))<Math.max(1,Math.round(fps*.08));const s=m.update({bass:beat?.22:.008,mid:0,treble:0},1/fps,true);peak=Math.max(peak,s.kick)}assert.ok(peak>.5);assert.equal(m.beatCount,4)}
});
test('播放器自动播放即可建立音频分析连接，分析器不再过度抹平瞬态',()=>{
 const source=fs.readFileSync(new URL('../pwa/audio-visualizer.js',import.meta.url),'utf8');assert.match(source,/addEventListener\('play', this\.onPlay\)/);assert.match(source,/removeEventListener\('play', this\.onPlay\)/);const smoothing=source.match(/smoothingTimeConstant\s*=\s*([\d.]+)/);assert.ok(smoothing&&Number(smoothing[1])<=.2);
});
test('三频传入3D场景且只在画布内震动，不抖动时钟或字幕DOM',()=>{
 const source=fs.readFileSync(new URL('../pwa/audio-visualizer.js',import.meta.url),'utf8');
 const shaders=fs.readFileSync(new URL('../pwa/stage-shaders.js',import.meta.url),'utf8');
 for(const key of ['u_bass','u_mid','u_high','u_shake','u_kick'])assert.ok(shaders.includes(key));
 assert.match(source,/frequencyBands\(this.data/);assert.match(source,/stageCamera\(d/);assert.match(source,/createStageParticles/);
 assert.doesNotMatch(source,/clock[^\n]*style[.]transform|lyrics[^\n]*style[.]transform/);
});
