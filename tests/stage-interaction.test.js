import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {stageBounds,StagePointerMotion} from '../pwa/stage-scene.js';

test('沉浸式不预留时钟黑带，横屏竖屏和4K始终使用完整画布',()=>{
 for(const [width,height] of [[2560,1440],[390,844],[3840,2160],[1080,1920]]){
  const rect={width,height,top:0},bounds=stageBounds(rect,{bottom:260},true);
  assert.equal(bounds.top,0);assert.equal(bounds.effectHeight,height);assert.equal(bounds.width,width);
 }
 assert.equal(stageBounds({width:292,height:270,top:100},{bottom:170},false).top,78);
});
test('无人交互时完全静止，真实鼠标移动平滑且坐标限幅',()=>{
 const p=new StagePointerMotion();for(let i=0;i<120;i++)p.update(1/30);
 assert.equal(p.moving,false);assert.equal(p.strength,0);assert.equal(p.bursts.length,0);
 p.move(8,-7);p.update(1/30);assert.ok(p.x>0&&p.x<1);assert.ok(p.y<0&&p.y>-1);assert.equal(p.tx,1);assert.equal(p.ty,-1);
 for(let i=0;i<120;i++)p.update(1/30);assert.equal(p.x,1);assert.equal(p.y,-1);assert.equal(p.moving,false);
});
test('点击扩散最多保留四组，每组1.15秒自动释放，无无界粒子累积',()=>{
 const p=new StagePointerMotion(),uniforms=p.uniforms;for(let i=0;i<10000;i++)p.burst(.1,.2);
 assert.equal(p.bursts.length,4);p.update(.1);assert.equal(p.uniforms,uniforms);assert.ok(p.uniforms.every(Number.isFinite));
 assert.equal(p.uniforms.length,16);assert.equal(p.uniforms[3],1);
 for(let i=0;i<12;i++)p.update(.1);assert.equal(p.bursts.length,0);assert.equal(p.uniforms[3],0);
});
test('离开舞台平滑归位，关闭动效和重置后不残留相机位移或粒子',()=>{
 const p=new StagePointerMotion();p.burst(.7,-.8);for(let i=0;i<20;i++)p.update(.1);p.leave();
 for(let i=0;i<30;i++)p.update(.1);assert.equal(p.x,0);assert.equal(p.y,0);assert.equal(p.strength,0);assert.equal(p.moving,false);
 p.burst(.2,.3);p.update(.1,true);assert.equal(p.strength,0);assert.equal(p.inside,false);assert.equal(p.bursts.length,0);
 p.move(NaN,Infinity);assert.equal(p.inside,false);
});
test('舞台使用现有WebGL与真实输入，不新增外部依赖或移动窗口',()=>{
 const read=f=>fs.readFileSync(new URL('../'+f,import.meta.url),'utf8');
 const src=read('pwa/audio-visualizer.js');assert.match(src,/pointerHost\.addEventListener\('pointermove'/);assert.match(src,/pointerHost\.removeEventListener\('pointermove'/);
 assert.match(src,/gl\.drawArrays\(gl\.POINTS,0,144\)/);assert.match(src,/document\.body\.classList\.contains\('immersive'\)/);
 assert.doesNotMatch(src,/setBounds|moveTo|setInterval|createOscillator/);
 assert.match(read('pwa/stage-visual.css'),/clock-stage\{background:transparent;pointer-events:none\}/);
});
