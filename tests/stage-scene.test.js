import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {wrapLyricText,glyphPoints,lyricPalette} from '../pwa/stage-lyric-texture.js';
import {createStageParticles,createStageTrails,stageLayout,stageCamera,renderScale,photoSize,coverUv,lyricStageLayers,lyricCue,PARTICLE_COUNT,TRAIL_COUNT,TRAIL_SEGMENTS} from '../pwa/stage-scene.js';
test('三维舞台种子和纵深光轨几何有界可复现，无随机计时器',()=>{
 assert.deepEqual(createStageParticles(),createStageParticles());assert.equal(createStageParticles().length,PARTICLE_COUNT*4);
 assert.ok(createStageParticles().every(x=>x>=0&&x<=1));
 const trails=createStageTrails();assert.equal(trails.length,TRAIL_COUNT*TRAIL_SEGMENTS*24);assert.ok(trails.every(Number.isFinite));assert.deepEqual(trails,createStageTrails());
});
test('舞台相机只有真实音频驱动，减少动效静止且不改变外层窗口',()=>{
 const zero={bass:0,mid:0,treble:0,kick:0,shakeX:0,shakeY:0};
 assert.deepEqual(stageCamera(zero,500),{yaw:0,pitch:0,zoom:1});
 const beat=stageCamera({...zero,bass:1,kick:1,shakeX:4},20);assert.ok(beat.zoom>1.05);assert.notEqual(beat.yaw,0);
 assert.deepEqual(stageCamera({...zero,bass:1,kick:1},20,true),{yaw:0,pitch:0,zoom:1});
});
test('横竖屏投影等比，照片完整展示且4K资源有上限',()=>{
 for(const [w,h]of [[292,196],[1920,1080],[900,1700],[3840,2100]]){
 const layout=stageLayout(w,h);assert.ok(Math.abs(layout.projection[0]/layout.projection[1]-h/w)<1e-8);
 const d=renderScale(w,h,3);assert.ok(w*h*d*d<=2300001);
 const p=photoSize(1600,800,layout.photoExtent);assert.equal(p[0]/p[1],2);
 }
 assert.equal(stageLayout(1920,1000).wide,true);assert.equal(stageLayout(400,800).wide,false);
});
test('歌词扫光依照真实行时间，支持回退拖动、空行、末句与同时间戳',()=>{
 const rows=[{time:2,text:'第一句'},{time:6,text:''},{time:6,text:'第三句'},{time:10,text:'末句'}];
 assert.deepEqual(lyricCue(rows,0,15),{index:-1,progress:0});
 assert.deepEqual(lyricCue(rows,4,15),{index:0,progress:.5});
 assert.deepEqual(lyricCue(rows,8,15),{index:2,progress:.5});
 assert.deepEqual(lyricCue(rows,15,15),{index:3,progress:1});
 assert.equal(lyricCue(rows,3).index,0);assert.deepEqual(lyricCue([],30),{index:-1,progress:0});
});
test('单一舞台入口，不复制参考项目代码，也不引入外网脚本或主窗口样式',()=>{
 const read=p=>fs.readFileSync(new URL('../'+p,import.meta.url),'utf8');
 const src=read('pwa/audio-visualizer.js'),css=read('pwa/stage-visual.css'),html=read('pwa/index.html');
 assert.doesNotMatch(src,/orbit-scene|orbit-shaders|createOscillator|https?:/);
 assert.match(src,/preserveDrawingBuffer:false/);assert.match(src,/document.hidden/);assert.match(src,/releaseGpu/);
 assert.doesNotMatch(css,/edge-pill|popout-card|body\.desktop-app/);
 assert.equal((html.match(/stage-visual.css/g)||[]).length,1);
 const pkg=JSON.parse(read('package.json'));assert.ok(pkg.build.files.includes('!pwa/orbit-scene.js'));assert.ok(pkg.build.files.includes('!pwa/orbit-shaders.js'));
});

test('字形点云有上限，长句和多语言按字宽换行，不注入HTML',()=>{
 assert.deepEqual(wrapLyricText('中文测试abcd',s=>Array.from(s).length,4),['中文测试','abcd']);
 assert.deepEqual(wrapLyricText('第一行\n第二行',s=>s.length,10),['第一行','第二行']);
 const pixels=new Uint8ClampedArray(400*200*4).fill(255),points=glyphPoints(pixels,400,200,1200);
 assert.ok(points.length/4<=1200);assert.ok(points.length>0);assert.ok(points.every(Number.isFinite));
 assert.ok(stageLayout(292,160).particles<stageLayout(1920,1080).particles);
});

test('3D歌词保留用户纯色、渐变方向和细描边，不强制覆写色板',()=>{
 const style=values=>({mode:values.mode,getPropertyValue:key=>values[key]||''});
 const solid=lyricPalette(style({'--lyric-color':'#ffffff','--lyric-stroke-width':'0.75px'}));
 assert.deepEqual(solid.colorA,[1,1,1]);assert.deepEqual(solid.colorB,[1,1,1]);assert.equal(solid.stroke,.75);
 const gradient=lyricPalette(style({mode:'gradient','--lyric-gradient-start':'#00ff00','--lyric-gradient-end':'#0000ff','--lyric-gradient-angle':'45','--lyric-stroke-width':'500'}));
 assert.deepEqual(gradient.colorA,[0,1,0]);assert.deepEqual(gradient.colorB,[0,0,1]);assert.equal(gradient.angle,Math.PI/4);assert.equal(gradient.stroke,1.5);
 const invalid=lyricPalette(style({'--lyric-color':'url(bad)','--lyric-stroke-width':'NaN'}));
 assert.ok(invalid.colorA.every(Number.isFinite));assert.equal(invalid.stroke,0);
});
test('GPU歌词独占当前行绘制，文字子层与伪元素同时隐藏且保留回退',()=>{
 const css=fs.readFileSync(new URL('../pwa/stage-visual.css',import.meta.url),'utf8');
 assert.match(css,/stage-gpu-lyrics \.lyric-current\{visibility:hidden!important/);
 assert.match(css,/stage-gpu-lyrics \.lyric-current \*/);
 assert.match(css,/stage-gpu-lyrics \.lyric-current::before/);
 assert.doesNotMatch(css,/\.lyric-current\{display:none/);
 const src=fs.readFileSync(new URL('../pwa/audio-visualizer.js',import.meta.url),'utf8');
 assert.match(src,/clearGlyph\(\)/);assert.match(src,/attributeFilter/);
});

test('参考舞台的相册在中央，同场景具有背板和前景景深，不再左右分栏',()=>{
 for(const [w,h]of [[1360,768],[430,780],[292,196]]){
  const l=stageLayout(w,h);assert.ok(Math.abs(l.photoCenter[0])<.3,'album remains central');
  assert.ok(l.backdropDepth<l.photoDepth);assert.ok(l.photoDepth<l.lyricDepth);assert.ok(l.lyricDepth<l.foregroundDepth);
  assert.ok(l.foregroundDepth<7,'foreground never crosses the near plane');
 }
});

test('背板cover不拉伸，中景歌词完整而前景允许透视放大',()=>{
 assert.deepEqual(coverUv(1600,800,1),[.5,1]);assert.deepEqual(coverUv(800,1600,1),[1,.5]);
 for(const [w,h]of [[1360,768],[430,780],[292,196]]){
  const l=stageLayout(w,h),layers=lyricStageLayers([0,0,1.1,.4],l);
  assert.equal(layers.length,2);assert.ok(layers[0].rect[2]<=.82);assert.ok(layers[0].rect[3]<=.22);
  assert.ok(layers[0].plane[2]<layers[1].plane[2]);assert.ok(layers[0].rect[1]-layers[1].rect[1]>.8);
  assert.equal(layers[0].alpha,1);assert.ok(layers[1].alpha<.3);
 }
});
