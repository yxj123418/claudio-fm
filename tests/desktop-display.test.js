import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import {EventEmitter} from 'node:events';import {createRequire} from 'node:module';
const {DesktopWidget}=createRequire(import.meta.url)('../desktop/widget.cjs');
class Window extends EventEmitter{
 constructor(options={}){super();this.options=options;this.bounds={x:0,y:0,width:options.width||76,height:options.height||306};this.visible=false;this.full=false;this.webContents=new EventEmitter();this.webContents.send=()=>{};this.webContents.setWindowOpenHandler=()=>{}}
 setBounds(b){this.bounds={...b}}getBounds(){return {...this.bounds}}setAlwaysOnTop(){}setSkipTaskbar(){}setIgnoreMouseEvents(){}setFullScreenable(){}setFullScreen(on){if(on)this.restoreBounds=this.getBounds();else if(this.restoreBounds)this.setBounds(this.restoreBounds);this.full=on;this.emit(on?'enter-full-screen':'leave-full-screen')}isFullScreen(){return this.full}isDestroyed(){return Boolean(this.destroyed)}isVisible(){return this.visible}isMinimized(){return false}restore(){}show(){this.visible=true}showInactive(){this.visible=true}hide(){this.visible=false}focus(){}destroy(){this.destroyed=true}loadURL(){return Promise.resolve()}
}
async function setup(directory){
 const area={x:-1920,y:0,width:1920,height:1040},bounds={...area,height:1080};
 const screen=new EventEmitter();screen.getPrimaryDisplay=screen.getDisplayNearestPoint=()=>({workArea:area,bounds});
 const ipcMain=new EventEmitter();ipcMain.handlers=new Map();ipcMain.handle=(name,fn)=>ipcMain.handlers.set(name,fn);ipcMain.removeHandler=name=>ipcMain.handlers.delete(name);
 const widget=new DesktopWidget({mainWindow:new Window(),BrowserWindow:Window,screen,ipcMain,app:{getPath:()=>directory},origin:'http://127.0.0.1:1234'});await widget.ready;return {widget,ipcMain,bounds};
}
test('原生全屏使用整个负坐标显示器，恢复浮卡时保留吸附位置',async()=>{
 const {widget,bounds}=await setup(fs.mkdtempSync(path.join(os.tmpdir(),'claudio-fullscreen-')));
 try{widget.setPanel('visual');const before=widget.mainWindow.getBounds(),anchor={...widget.anchor};widget.setImmersive(true);assert.equal(widget.mainWindow.isFullScreen(),true);assert.deepEqual(widget.mainWindow.getBounds(),bounds);assert.equal(widget.lyricsWindow.isVisible(),false);widget.onMove();assert.deepEqual(widget.anchor,anchor);widget.ignore(true);assert.equal(widget.ignoring,false);widget.setImmersive(false);assert.deepEqual(widget.mainWindow.getBounds(),before);assert.deepEqual(widget.anchor,anchor)}finally{widget.destroy()}
});
test('歌词关闭保存至独立窗口状态，更新/显示插件/重启不再强行开启',async()=>{
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),'claudio-lyrics-close-'));let {widget,ipcMain}=await setup(directory);
 try{
  const event={sender:widget.lyricsWindow.webContents,senderFrame:{url:'http://127.0.0.1:1234/desktop-lyrics.html'}};
  ipcMain.emit('widget:lyrics-action',event,'close');assert.equal(widget.lyrics.visible,false);widget.updateLyrics({current:'下一句歌词',levels:[1,0,0]});widget.show();assert.equal(widget.lyricsWindow.isVisible(),false);widget.save();
  assert.equal(JSON.parse(fs.readFileSync(widget.stateFile)).lyrics.visible,false);widget.destroy();({widget}=await setup(directory));assert.equal(widget.lyrics.visible,false);assert.equal(widget.lyricsWindow.isVisible(),false);
  widget.setLyricsVisible(true);assert.equal(widget.lyricsWindow.isVisible(),true);
 }finally{widget.destroy()}
});
test('非受信任窗口不能请求全屏或关闭桌面歌词',async()=>{
 const {widget,ipcMain}=await setup(fs.mkdtempSync(path.join(os.tmpdir(),'claudio-display-auth-')));
 try{const bad={sender:{},senderFrame:{url:'https://untrusted.invalid/'}};assert.equal(ipcMain.handlers.get('widget:immersive')(bad,true),null);ipcMain.emit('widget:lyrics-action',bad,'close');assert.equal(widget.lyrics.visible,true);assert.equal(widget.mainWindow.isFullScreen(),false)}finally{widget.destroy()}
});

test('透明窗口的原生全屏事件可恢复浮卡，不依赖不可靠的状态查询',async()=>{
 const {widget,bounds}=await setup(fs.mkdtempSync(path.join(os.tmpdir(),'claudio-fullscreen-events-')));
 try{
  widget.mainWindow.isFullScreen=()=>false;
  widget.setPanel('visual');const before=widget.mainWindow.getBounds(),anchor={...widget.anchor};
  widget.setImmersive(true);assert.equal(widget.snapshot().immersive,true);assert.deepEqual(widget.mainWindow.getBounds(),bounds);
  widget.mainWindow.setFullScreen(false);
  assert.equal(widget.snapshot().immersive,false);assert.deepEqual(widget.mainWindow.getBounds(),before);assert.deepEqual(widget.anchor,anchor);assert.equal(widget.lyricsWindow.isVisible(),true);
 }finally{widget.destroy()}
});

test('待机声波模式移除后不暴露原生入口，菜单和独立歌词保持原行为',async()=>{
 const {widget,ipcMain}=await setup(fs.mkdtempSync(path.join(os.tmpdir(),'claudio-menu-only-')));
 try{
  assert.equal(ipcMain.handlers.has('widget:ambient'),false);assert.equal(typeof widget.setAmbient,'undefined');assert.equal(Object.hasOwn(widget.snapshot(),'ambient'),false);
  const before=widget.mainWindow.getBounds(),anchor={...widget.anchor};
  for(const panel of ['player','volume','chat','visual','queue','settings',null]){widget.setPanel(panel);assert.deepEqual(widget.mainWindow.getBounds(),before);assert.deepEqual(widget.anchor,anchor)}
  widget.ignore(true);assert.equal(widget.ignoring,true);widget.updateLyrics({current:'音乐真实歌词'});assert.equal(widget.lyricsWindow.isVisible(),true);
  widget.setLyricsVisible(false);widget.hide();widget.show();assert.equal(widget.lyricsWindow.isVisible(),false);assert.deepEqual(widget.mainWindow.getBounds(),before);assert.deepEqual(widget.anchor,anchor);
  widget.setLyricsVisible(true);assert.equal(widget.lyricsWindow.isVisible(),true);
 }finally{widget.destroy()}
});


test('歌词横竖方向、独立尺寸与隐藏状态可持久保存',async()=>{
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),'claudio-lyrics-direction-'));let {widget,ipcMain}=await setup(directory);
 try{
  assert.equal(widget.lyrics.orientation,'horizontal');
  widget.resizeLyrics({width:640,height:90});const horizontal=widget.lyricsWindow.getBounds();
  widget.setLyricsVisible(false);widget.setLyricsOrientation('vertical');
  assert.equal(widget.lyricsWindow.isVisible(),false);assert.equal(widget.lyrics.orientation,'vertical');
  assert.equal(widget.snapshot().lyricsOrientation,'vertical');
  let b=widget.lyricsWindow.getBounds();assert.ok(b.height>b.width);assert.ok(b.x>=-1920&&b.x+b.width<=0&&b.y>=0&&b.y+b.height<=1040);
  widget.resizeLyrics({width:140,height:520});widget.save();widget.destroy();({widget,ipcMain}=await setup(directory));
  assert.equal(widget.lyrics.orientation,'vertical');assert.equal(widget.lyrics.visible,false);assert.equal(widget.dockSize.width,140);assert.equal(widget.dockSize.height,520);widget.save();
  assert.deepEqual(Object.keys(JSON.parse(fs.readFileSync(widget.stateFile)).lyrics.layouts.vertical).sort(),['height','width','x','y']);
  widget.setLyricsOrientation('invalid');assert.equal(widget.lyrics.orientation,'vertical');
  widget.setLyricsOrientation('horizontal');assert.equal(widget.dockSize.width,640);assert.equal(widget.dockSize.height,90);assert.deepEqual(widget.lyricsWindow.getBounds(),horizontal);
  const event={sender:widget.lyricsWindow.webContents,senderFrame:{url:'http://127.0.0.1:1234/desktop-lyrics.html'}};
  ipcMain.emit('widget:lyrics-action',event,'orientation');assert.equal(widget.lyrics.orientation,'vertical');
  widget.show();widget.setLyricsVisible(true);assert.equal(widget.lyricsWindow.isVisible(),true);
 }finally{widget.destroy()}
});
test('歌词竖排按高度自适应，手动尺寸和屏幕边界优先',async()=>{
 const {widget}=await setup(fs.mkdtempSync(path.join(os.tmpdir(),'claudio-lyrics-fit-')));
 try{
  widget.setLyricsOrientation('vertical');let b=widget.fitLyrics({width:116,height:800});assert.equal(b.height,800);assert.ok(b.width<240);
  b=widget.fitLyrics({width:2500,height:3000});assert.ok(b.x>=-1920&&b.x+b.width<=0&&b.y>=0&&b.y+b.height<=1040);
  widget.lyrics.style.autoWidth=false;b=widget.fitLyrics({width:120,height:800});assert.equal(b.height,widget.dockSize.height);assert.equal(b.width,120);
 }finally{widget.destroy()}
});
test('播放卡保留歌词重开入口，托盘和歌词条都有方向入口',()=>{
 const html=fs.readFileSync(new URL('../pwa/index.html',import.meta.url),'utf8');
 assert.match(html,/id="lyrics-toggle"/);assert.match(html,/id="lyrics-orientation"/);
 const desktop=fs.readFileSync(new URL('../desktop/main.cjs',import.meta.url),'utf8');assert.match(desktop,/显示桌面歌词/);assert.match(desktop,/竖向显示/);
 const lyrics=fs.readFileSync(new URL('../pwa/desktop-lyrics.html',import.meta.url),'utf8');assert.match(lyrics,/id="lyrics-direction"/);
});

test('歌词拖动使用按下时的屏幕坐标基准，连续移动不累积漂移',async()=>{
 const {widget}=await setup(fs.mkdtempSync(path.join(os.tmpdir(),'claudio-lyrics-drag-')));
 let cursor={x:-1100,y:400};widget.screen.getCursorScreenPoint=()=>({...cursor});
 try{
  widget.resizeLyrics({width:470,height:100});widget.dockPosition={x:-1400,y:300};widget.placeLyrics();const before=widget.lyricsWindow.getBounds();
  assert.equal(widget.beginLyricsGesture({kind:'move',pointerId:1}),true);
  cursor={x:-1018,y:431};widget.updateLyricsGesture({pointerId:1});
  const after=widget.lyricsWindow.getBounds();assert.equal(after.x,before.x+82);assert.equal(after.y,before.y+31);assert.equal(after.width,before.width);assert.equal(after.height,before.height);
  widget.updateLyricsGesture({pointerId:1});assert.deepEqual(widget.lyricsWindow.getBounds(),after);
  widget.fitLyrics({width:800,height:170});assert.deepEqual(widget.lyricsWindow.getBounds(),after);
  widget.endLyricsGesture({pointerId:1});assert.equal(widget.lyricsWindow.getBounds().x,after.x);assert.equal(widget.lyricsWindow.getBounds().y,after.y);assert.equal(widget.lyricsWindow.getBounds().width,800);
  widget.save();const saved=JSON.parse(fs.readFileSync(widget.stateFile));assert.equal(saved.lyrics.x,after.x);assert.equal(saved.lyrics.y,after.y);
 }finally{widget.destroy()}
});
test('歌词移动和缩放互斥，错误指针、非歌词窗口和隐藏窗口不能劫持拖动',async()=>{
 const {widget,ipcMain}=await setup(fs.mkdtempSync(path.join(os.tmpdir(),'claudio-lyrics-gesture-auth-')));
 let cursor={x:-900,y:500};widget.screen.getCursorScreenPoint=()=>({...cursor});
 try{
  const bad={sender:widget.mainWindow.webContents,senderFrame:{url:'http://127.0.0.1:1234/'}};
  ipcMain.emit('widget:lyrics-gesture',bad,{phase:'start',kind:'move',pointerId:1});assert.ok(!widget.lyricGesture);
  widget.dockPosition={x:-1400,y:300};widget.placeLyrics();
  assert.equal(widget.beginLyricsGesture({kind:'resize',pointerId:2}),true);assert.equal(widget.beginLyricsGesture({kind:'move',pointerId:3}),false);
  const before=widget.lyricsWindow.getBounds();cursor={x:-800,y:540};widget.updateLyricsGesture({pointerId:3});assert.deepEqual(widget.lyricsWindow.getBounds(),before);
  widget.updateLyricsGesture({pointerId:2});const after=widget.lyricsWindow.getBounds();assert.equal(after.x,before.x);assert.equal(after.y,before.y);assert.equal(after.width,before.width+100);assert.equal(after.height,before.height+40);
  widget.endLyricsGesture({pointerId:3});assert.ok(widget.lyricGesture);widget.setLyricsVisible(false);assert.ok(!widget.lyricGesture);assert.equal(widget.beginLyricsGesture({kind:'move',pointerId:4}),false);
 }finally{widget.destroy()}
});
test('歌词拖动越界受显示器约束，取消后迟到事件不改变位置',async()=>{
 const {widget}=await setup(fs.mkdtempSync(path.join(os.tmpdir(),'claudio-lyrics-drag-bounds-')));
 let cursor={x:-1100,y:400};widget.screen.getCursorScreenPoint=()=>({...cursor});
 try{
  widget.beginLyricsGesture({kind:'move',pointerId:1});cursor={x:30000,y:-30000};widget.updateLyricsGesture({pointerId:1});const b=widget.lyricsWindow.getBounds();assert.ok(b.x>=-1920&&b.x+b.width<=0&&b.y>=0&&b.y+b.height<=1040);
  widget.endLyricsGesture({pointerId:1,cancel:true});cursor={x:-500,y:500};widget.updateLyricsGesture({pointerId:1});assert.deepEqual(widget.lyricsWindow.getBounds(),b);
 }finally{widget.destroy()}
});

test('入口爆炸 IPC 只接受主窗口，800ms后结束且从不改动透明区域',async()=>{
 const {widget,ipcMain}=await setup(fs.mkdtempSync(path.join(os.tmpdir(),'claudio-burst-')));
 try{
  const handler=ipcMain.handlers.get('widget:entry-burst'),before=widget.mainWindow.getBounds(),anchor={...widget.anchor};
  assert.equal(handler({sender:{},senderFrame:{url:'https://untrusted.invalid'}}),null);
  const valid={sender:widget.mainWindow.webContents,senderFrame:{url:'http://127.0.0.1:1234/'}};
  handler(valid);assert.equal(widget.entryBurst,true);assert.deepEqual(widget.mainWindow.getBounds(),before);assert.deepEqual(widget.anchor,anchor);widget.ignore(true);
  await new Promise(resolve=>setTimeout(resolve,850));assert.equal(widget.entryBurst,false);assert.equal(widget.ignoring,true);assert.deepEqual(widget.mainWindow.getBounds(),before);assert.deepEqual(widget.anchor,anchor);
  widget.setPanel('visual');widget.setImmersive(true);assert.equal(handler(valid),null);
 }finally{widget.destroy()}
});


test('手动拉伸歌词同步等比缩放；分轴调整可还原，不污染基础字号',async()=>{
 const {widget}=await setup(fs.mkdtempSync(path.join(os.tmpdir(),'claudio-lyrics-scale-')));
 try{
  assert.equal(widget.lyricsSnapshot().textScale,1);
  widget.resizeLyrics({width:940,height:152});assert.equal(widget.lyricsSnapshot().textScale,2);
  widget.resizeLyrics({width:470,height:152});assert.equal(widget.lyricsSnapshot().textScale,1);
  widget.resizeLyrics({width:940,height:152});assert.equal(widget.lyricsSnapshot().textScale,2);
  assert.equal(widget.lyrics.style.fontSize,14);
  widget.fitLyrics({width:1700,height:500});assert.equal(widget.lyricsSnapshot().textScale,2);
 }finally{widget.destroy()}
});
test('横竖排独立保存缩放，重启/移动不改变字号，重置大小恢复一倍',async()=>{
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),'claudio-lyrics-scale-save-'));let {widget,ipcMain}=await setup(directory);
 try{
  widget.resizeLyrics({width:940,height:152});widget.setLyricsOrientation('vertical');assert.equal(widget.lyricsSnapshot().textScale,1);
  widget.resizeLyrics({width:168,height:660});assert.equal(widget.lyricsSnapshot().textScale,1.5);
  widget.save();widget.destroy();({widget,ipcMain}=await setup(directory));assert.equal(widget.lyricsSnapshot().textScale,1.5);
  widget.setLyricsOrientation('horizontal');assert.equal(widget.lyricsSnapshot().textScale,2);
  let cursor={x:-1000,y:300};widget.screen.getCursorScreenPoint=()=>cursor;widget.beginLyricsGesture({kind:'move',pointerId:1});cursor={x:-990,y:310};widget.updateLyricsGesture({pointerId:1});widget.endLyricsGesture({pointerId:1});assert.equal(widget.lyricsSnapshot().textScale,2);
  const event={sender:widget.lyricsWindow.webContents,senderFrame:{url:'http://127.0.0.1:1234/desktop-lyrics.html'}};
  ipcMain.emit('widget:lyrics-action',event,'reset-size');assert.equal(widget.lyricsSnapshot().textScale,1);assert.equal(widget.dockSize.width,470);
  widget.setLyricsOrientation('vertical');assert.equal(widget.lyricsSnapshot().textScale,1.5);
 }finally{widget.destroy()}
});
test('长句自动扩窗不放大文字，从扩展窗口开始手动缩放也不会跳字号',async()=>{
 const {widget}=await setup(fs.mkdtempSync(path.join(os.tmpdir(),'claudio-lyrics-scale-fit-')));
 let cursor={x:-1100,y:200};widget.screen.getCursorScreenPoint=()=>cursor;
 try{
  widget.fitLyrics({width:1200,height:200});assert.equal(widget.lyricsSnapshot().textScale,1);
  widget.beginLyricsGesture({kind:'resize',pointerId:1});assert.equal(widget.lyricsSnapshot().textScale,1);
  cursor={x:-980,y:220};widget.updateLyricsGesture({pointerId:1});assert.ok(Math.abs(widget.lyricsSnapshot().textScale-1.1)<1e-8);
  widget.endLyricsGesture({pointerId:1});widget.save();assert.ok(Math.abs(widget.lyricsSnapshot().textScale-1.1)<1e-8);
  widget.fitLyrics({width:1800,height:600});assert.ok(Math.abs(widget.lyricsSnapshot().textScale-1.1)<1e-8);
 }finally{widget.destroy()}
});
test('旧版自定义窗口迁移不突变字号；非法缩放参考数据安全回退',async()=>{
 for(const scaleBases of [undefined,{horizontal:{width:0,height:Infinity},vertical:{width:-1,height:'x'}}]){
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'claudio-lyrics-scale-legacy-'));
  fs.writeFileSync(path.join(directory,'widget-window.json'),JSON.stringify({lyrics:{width:640,height:100,scaleBases}}));
  const {widget}=await setup(directory);try{assert.equal(widget.lyricsSnapshot().textScale,1);widget.resizeLyrics({width:1280,height:200});assert.equal(widget.lyricsSnapshot().textScale,2)}finally{widget.destroy()}
 }
});


test('悬停打开原生面板不抢占焦点，点击打开仍可获取焦点',async()=>{
 const {widget,ipcMain}=await setup(fs.mkdtempSync(path.join(os.tmpdir(),'claudio-panel-hover-focus-')));
 try{
  let focuses=0;widget.mainWindow.show();widget.mainWindow.focus=()=>focuses++;
  const event={sender:widget.mainWindow.webContents,senderFrame:{url:'http://127.0.0.1:1234/'}};
  ipcMain.handlers.get('widget:panel')(event,'volume',{focus:false});assert.equal(focuses,0);assert.equal(widget.panel,'volume');
  ipcMain.handlers.get('widget:panel')(event,'chat');assert.equal(focuses,1);assert.equal(widget.panel,'chat');
 }finally{widget.destroy()}
});


test('五种停靠方向的悬停、切面板及粒子延迟清理保持同一原生绘制区',async()=>{
 const {widget,ipcMain}=await setup(fs.mkdtempSync(path.join(os.tmpdir(),'claudio-stationary-surface-')));
 try{
  const event={sender:widget.mainWindow.webContents,senderFrame:{url:'http://127.0.0.1:1234/'}};
  for(const edge of ['left','right','top','bottom',null]){
   widget.edge=edge;widget.anchor={x:-1200,y:180};widget.layout();
   const before=widget.mainWindow.getBounds(),anchor={...widget.anchor};let calls=0;
   const setBounds=widget.mainWindow.setBounds.bind(widget.mainWindow);
   widget.mainWindow.setBounds=b=>{calls++;setBounds(b)};
   for(let n=0;n<3;n++){
    ipcMain.emit('widget:hover',event,true);widget.reserveEntryBurst();
    for(const panel of ['player','volume','chat','visual','queue','settings',null])widget.setPanel(panel,{focus:false});
    ipcMain.emit('widget:hover',event,false);
   }
   assert.deepEqual(widget.mainWindow.getBounds(),before);assert.deepEqual(widget.anchor,anchor);assert.equal(calls,0,edge+' must never resize on hover');
   widget.mainWindow.setBounds=setBounds;
  }
  const before=widget.mainWindow.getBounds();await new Promise(resolve=>setTimeout(resolve,850));
  assert.equal(widget.entryBurst,false);assert.deepEqual(widget.mainWindow.getBounds(),before);
 }finally{widget.destroy()}
});

test('延迟程序移动事件不污染吸附锚点，真正拖拽仍能更新位置',async()=>{
 const {widget}=await setup(fs.mkdtempSync(path.join(os.tmpdir(),'claudio-anchor-guard-')));
 try{
  const before={...widget.anchor},b=widget.mainWindow.getBounds();
  widget.mainWindow.setBounds({...b,x:b.x+30,y:b.y+20});widget.onMove();
  assert.deepEqual(widget.anchor,before);
  widget.mainWindow.emit('will-move');widget.onMove();
  assert.deepEqual(widget.anchor,{x:before.x+30,y:before.y+20});
  widget.finishMove();assert.equal(widget.dragging,false);
 }finally{widget.destroy()}
});

test('歌词原生拥有关系阻止主窗口覆盖，不改变默认尺寸或抢走输入焦点',async()=>{
 const {widget}=await setup(fs.mkdtempSync(path.join(os.tmpdir(),'claudio-lyrics-owner-')));
 try{
  assert.equal(widget.lyricsWindow.options.parent,widget.mainWindow);
  assert.equal(widget.lyricsWindow.options.focusable,false);
  assert.equal(widget.lyricsWindow.options.frame,false);
  assert.equal(widget.lyricsWindow.options.width,470);
  assert.equal(widget.lyricsWindow.options.height,76);
 }finally{widget.destroy()}
});
// Exercise native event ordering, not just the pure snap-distance calculation.
for(const startEdge of ['left','right','top','bottom'])for(const targetEdge of ['left','right','top','bottom']){
 test('拖拽末帧 move 延迟：'+startEdge+' → '+targetEdge+' 仍按松手位置吸附',async()=>{
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'claudio-docking-final-'));
  const {widget}=await setup(directory);
  try{
   widget.edge=startEdge;widget.anchor={x:-1270,y:320};widget.layout();
   const area=widget.area(),rail=widget.lastLayout.orientation==='horizontal'?{width:352,height:76}:{width:76,height:352};
   const target={x:area.x+650,y:320};
   if(targetEdge==='left')target.x=area.x+8;
   if(targetEdge==='right')target.x=area.x+area.width-rail.width-8;
   if(targetEdge==='top')target.y=area.y+8;
   if(targetEdge==='bottom')target.y=area.y+area.height-rail.height-8;
   const before=widget.mainWindow.getBounds(),offset={x:widget.lastLayout.railLeft,y:widget.lastLayout.railTop};
   const final={...before,x:target.x-offset.x,y:target.y-offset.y};
   widget.mainWindow.emit('will-move',{},final);widget.mainWindow.setBounds(final);
   // Windows can deliver moved before the final queued move is handled.
   widget.mainWindow.emit('moved');
   assert.equal(widget.edge,targetEdge);assert.equal(widget.dragging,false);
   const docked=widget.mainWindow.getBounds(),anchor={...widget.anchor};
   widget.mainWindow.emit('move');assert.deepEqual(widget.mainWindow.getBounds(),docked);assert.deepEqual(widget.anchor,anchor);
   const b=widget.lastLayout;
   if(targetEdge==='left')assert.equal(b.x+b.railLeft,area.x);
   if(targetEdge==='right')assert.equal(b.x+b.railLeft+76,area.x+area.width);
   if(targetEdge==='top')assert.equal(b.y+b.railTop,area.y);
   if(targetEdge==='bottom')assert.equal(b.y+b.railTop+76,area.y+area.height);
   widget.save();assert.equal(JSON.parse(fs.readFileSync(widget.stateFile)).edge,targetEdge);
  }finally{widget.destroy()}
 });
}
test('拖拽中浮卡刷新不得拉回旧边，松手后再提交新吸附边',async()=>{
 const {widget}=await setup(fs.mkdtempSync(path.join(os.tmpdir(),'claudio-docking-refresh-')));
 try{
  widget.edge='left';widget.layout();const before=widget.mainWindow.getBounds();
  const moved={...before,x:before.x+720,y:before.y-40};
  widget.mainWindow.emit('will-move',{},moved);widget.mainWindow.setBounds(moved);widget.mainWindow.emit('move');
  const anchor={...widget.anchor};widget.setPanel('player',{focus:false});
  assert.deepEqual(widget.mainWindow.getBounds(),moved);assert.deepEqual(widget.anchor,anchor);
  widget.mainWindow.emit('moved');assert.equal(widget.edge,null);
 }finally{widget.destroy()}
});
test('松手前最后一段移动必须覆盖上一次 move 坐标',async()=>{
 const {widget}=await setup(fs.mkdtempSync(path.join(os.tmpdir(),'claudio-docking-last-position-')));
 try{
  widget.edge='left';widget.layout();const before=widget.mainWindow.getBounds();
  const middle={...before,x:-1200,y:200};widget.mainWindow.emit('will-move',{},middle);widget.mainWindow.setBounds(middle);widget.mainWindow.emit('move');
  widget.mainWindow.setBounds({...middle,x:-widget.lastLayout.railLeft-76-8});
  widget.mainWindow.emit('moved');assert.equal(widget.edge,'right');
 }finally{widget.destroy()}
});
