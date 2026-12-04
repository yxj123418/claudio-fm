import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
const {widgetBounds,burstBounds,menuSurfaceBounds,snapWidget,railSize,floatOptions}=createRequire(import.meta.url)('../desktop/widget.cjs');
const desktop={x:0,y:0,width:1920,height:1080};
const inside=(b,a)=>b.x>=a.x&&b.y>=a.y&&b.x+b.width<=a.x+a.width&&b.y+b.height<=a.y+a.height;
test('悬浮窗默认透明、置顶、跳过任务栏、不可缩放',()=>{const o=floatOptions();assert.equal(o.transparent,true);assert.equal(o.backgroundColor,'#00000000');assert.equal(o.frame,false);assert.equal(o.skipTaskbar,true);assert.equal(o.alwaysOnTop,true);assert.equal(o.resizable,false)});
test('折叠逻辑区域仍仅描述76像素胶囊，不改变可见布局',()=>{const b=widgetBounds({x:20,y:200},desktop,false);assert.equal(b.x,20);assert.equal(b.y,200);assert.equal(b.width,76);assert.equal(b.height,352);assert.equal(b.railTop,0);assert.equal(b.side,'right')});
test('自由悬浮在右半屏时浮卡向左展开',()=>{const b=widgetBounds({x:1830,y:500},desktop,true);assert.equal(b.side,'left');assert.ok(inside(b,desktop))});
for(const [edge,position,direction] of [
 ['left',{x:12,y:387},'right'],['right',{x:1832,y:387},'left'],
 ['top',{x:922,y:12},'down'],['bottom',{x:922,y:716},'up']
]){
 test('靠近'+edge+'边32像素内吸附，卡片朝'+direction+'展开',()=>{
  const s=snapWidget(position,desktop);assert.equal(s.edge,edge);
  const b=widgetBounds(s.anchor,desktop,true,undefined,false,edge);assert.equal(b.side,direction);assert.ok(inside(b,desktop));
  const compact=widgetBounds(s.anchor,desktop,false,undefined,false,edge);
  assert.equal(compact.width,railSize(edge).width);assert.equal(compact.height,railSize(edge).height);
  if(edge==='left')assert.equal(compact.x,desktop.x);
  if(edge==='right')assert.equal(compact.x+compact.width,desktop.x+desktop.width);
  if(edge==='top')assert.equal(compact.y,desktop.y);
  if(edge==='bottom')assert.equal(compact.y+compact.height,desktop.y+desktop.height);
 });
 test(edge+'边仅悬停时扩大命中区域，胶囊原位且不越界',()=>{
  const s=snapWidget(position,desktop),c=widgetBounds(s.anchor,desktop,false,undefined,false,edge),h=widgetBounds(s.anchor,desktop,false,undefined,true,edge);
  assert.ok(inside(h,desktop));assert.equal(h.x+h.railLeft,c.x);assert.equal(h.y+h.railTop,c.y);
  assert.ok(h.width>c.width||h.height>c.height);
 });
}
test('远离四边后可自由摆放，不强行拉回屏幕边缘',()=>{const p={x:800,y:400};const s=snapWidget(p,desktop);assert.equal(s.edge,null);assert.deepEqual(s.anchor,p)});
test('从横向底边拖离，转换为竖向但保持中心点',()=>{const p={x:800,y:400},s=snapWidget(p,desktop,'bottom');assert.equal(s.edge,null);assert.equal(s.anchor.x+38,p.x+176);assert.equal(s.anchor.y+176,p.y+38)});
test('角落等距时保留已有吸附边，不来回跳转方向',()=>{assert.equal(snapWidget({x:10,y:10},desktop,'left').edge,'left');assert.equal(snapWidget({x:10,y:10},desktop,'top').edge,'top')});
test('工作区变化后按原吸附边重新对齐',()=>{const small={x:-1280,y:40,width:1280,height:680};const b=widgetBounds({x:1900,y:900},small,false,undefined,false,'right');assert.equal(b.x+b.width,0);assert.ok(inside(b,small))});
for(const area of [{x:-1280,y:0,width:1280,height:720},{x:0,y:0,width:640,height:480},{x:300,y:-1080,width:1920,height:1040}]){
 test('四边在工作区'+JSON.stringify(area)+'下均不越界',()=>{
  for(const edge of ['left','right','top','bottom'])for(const anchor of [{x:area.x+20,y:area.y+20},{x:area.x+area.width-10,y:area.y+area.height-10}])for(const expanded of [false,true])for(const hover of [false,true]){
   const b=widgetBounds(anchor,area,expanded,undefined,hover,edge);assert.ok(inside(b,area),JSON.stringify({edge,expanded,hover,b}));
  }
 });
}

test('歌词尺寸受显示器边界约束，支持负坐标屏幕和无效输入',()=>{const {lyricBounds}=createRequire(import.meta.url)('../desktop/widget.cjs');for(const area of [desktop,{x:-1280,y:0,width:1280,height:720}]){const b=lyricBounds({x:area.x+10000,y:-10000},{width:99999,height:99999},area);assert.ok(inside(b,area));assert.equal(b.width,area.width-16);const d=lyricBounds(null,{width:NaN,height:Infinity},area);assert.equal(d.width,470);assert.equal(d.height,76)}});

test('入口爆炸只扩展透明绘制区，四边与负坐标屏幕保持菜单和卡片原位',()=>{
 for(const area of [desktop,{x:-1280,y:-80,width:1280,height:720}])for(const edge of ['left','right','top','bottom',null])for(const expanded of [true,false]){
  const before=widgetBounds({x:area.x+220,y:area.y+110},area,expanded,undefined,true,edge),after=burstBounds(before,area);
  assert.ok(inside(after,area));assert.equal(after.x+after.railLeft,before.x+before.railLeft);assert.equal(after.y+after.railTop,before.y+before.railTop);
  assert.equal(after.x+after.cardLeft,before.x+before.cardLeft);assert.equal(after.y+after.cardTop,before.y+before.cardTop);
  assert.ok(after.width>=before.width&&after.height>=before.height);assert.equal(after.cardWidth,before.cardWidth);assert.equal(after.cardHeight,before.cardHeight);
 }
});


test('稳定绘制区包含原卡片和粒子区域，负坐标及小屏仍保留原胶囊锚点',()=>{
 for(const area of [desktop,{x:-1280,y:-80,width:1280,height:720},{x:0,y:0,width:640,height:480}])for(const edge of ['left','right','top','bottom',null]){
  const anchor={x:area.x+220,y:area.y+110};
  const compact=widgetBounds(anchor,area,false,undefined,false,edge);
  const card=widgetBounds(anchor,area,true,undefined,false,edge);
  const surface=menuSurfaceBounds(anchor,area,undefined,edge);
  assert.ok(inside(surface,area));
  assert.equal(surface.x+surface.railLeft,compact.x);assert.equal(surface.y+surface.railTop,compact.y);
  assert.equal(surface.x+surface.cardLeft,card.x+card.cardLeft);assert.equal(surface.y+surface.cardTop,card.y+card.cardTop);
  assert.equal(surface.cardWidth,card.cardWidth);assert.equal(surface.cardHeight,card.cardHeight);
 }
});


test('小插件卡片最大320×576，不随透明宿主大小放大，胶囊逻辑尺寸不变',()=>{
 for(const edge of ['left','right','top','bottom',null])for(const size of [undefined,{width:650,height:900},{width:1600,height:1200}]){
  const b=menuSurfaceBounds({x:100,y:100},desktop,size,edge);
  assert.equal(b.cardWidth,320);assert.ok(b.cardHeight<=576);
  const rail=railSize(edge);assert.equal(Math.min(rail.width,rail.height),76);assert.equal(Math.max(rail.width,rail.height),352);
 }
});

test('歌词边缘保留一逻辑像素，避免非整数显示缩放将窗口舍入到屏幕外',()=>{
 const {lyricBounds}=createRequire(import.meta.url)('../desktop/widget.cjs');
 for(const area of [{x:0,y:0,width:2048,height:1114},{x:-2048,y:-200,width:2048,height:1114}]){
  for(const pos of [{x:-10000,y:-10000},{x:10000,y:10000}]){
   const b=lyricBounds(pos,{width:9999,height:9999},area,'vertical');
   assert.ok(b.x>=area.x+1&&b.y>=area.y+1);
   assert.ok(b.x+b.width+1<=area.x+area.width&&b.y+b.height+1<=area.y+area.height);
  }
 }
});

for(const previousEdge of ['left','top'])for(const edge of ['left','right','top','bottom'])for(const overshoot of [96,320]){
 test('快速拖过'+edge+'边 '+overshoot+' DIP 仍吸附，不因旧方向 '+previousEdge+' 退回自由模式',()=>{
  const area={x:-1280,y:40,width:1280,height:680},rail=railSize(previousEdge);
  const anchor={x:area.x+(area.width-rail.width)/2,y:area.y+(area.height-rail.height)/2};
  if(edge==='left')anchor.x=area.x-overshoot;
  if(edge==='right')anchor.x=area.x+area.width-rail.width+overshoot;
  if(edge==='top')anchor.y=area.y-overshoot;
  if(edge==='bottom')anchor.y=area.y+area.height-rail.height+overshoot;
  const snapped=snapWidget(anchor,area,previousEdge);assert.equal(snapped.edge,edge);
  assert.ok(inside(widgetBounds(snapped.anchor,area,false,undefined,false,snapped.edge),area));
 });
}
