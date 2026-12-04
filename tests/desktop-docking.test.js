import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {EventEmitter} from 'node:events';
import {createRequire} from 'node:module';
const {DesktopWidget,railSize}=createRequire(import.meta.url)('../desktop/widget.cjs');
const ENTER_MOVE=0x0231,EXIT_MOVE=0x0232;
class Window extends EventEmitter{
 constructor(options={}){super();this.options=options;this.bounds={x:0,y:0,width:76,height:352};this.visible=false;this.messages=new Map();this.webContents=new EventEmitter();this.webContents.send=()=>{};this.webContents.setWindowOpenHandler=()=>{}}
 getBounds(){return {...this.bounds}}setBounds(b){this.bounds={...b}}setAlwaysOnTop(){}setSkipTaskbar(){}setIgnoreMouseEvents(){}isFullScreen(){return false}isMinimized(){return false}isVisible(){return this.visible}isDestroyed(){return false}showInactive(){this.visible=true}hide(){this.visible=false}focus(){}destroy(){}loadURL(){return Promise.resolve()}
 hookWindowMessage(id,callback){this.messages.set(id,callback)}unhookWindowMessage(id){this.messages.delete(id)}
}
async function setup(){
 const area={x:-1920,y:40,width:1920,height:1000},screen=new EventEmitter(),ipcMain=new EventEmitter();
 let point={x:area.x+700,y:area.y+350};
 screen.getPrimaryDisplay=screen.getDisplayNearestPoint=()=>({workArea:area,bounds:{...area,height:1040}});screen.getCursorScreenPoint=()=>({...point});
 ipcMain.handlers=new Map();ipcMain.handle=(id,fn)=>ipcMain.handlers.set(id,fn);ipcMain.removeHandler=id=>ipcMain.handlers.delete(id);
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),'claudio-native-snap-'));
 const widget=new DesktopWidget({mainWindow:new Window(),BrowserWindow:Window,screen,ipcMain,app:{getPath:()=>directory},origin:'http://127.0.0.1:1234'});
 await widget.ready;
 return {widget,area,point:value=>{point={...value}}};
}
// Native Windows dragging may constrain the much larger transparent HWND while
// the user is pulling its small visible grip to a screen edge. The cursor is
// authoritative; synthetic tests that set arbitrary negative HWND bounds miss it.
for(const startEdge of ['left','right','top','bottom'])for(const target of ['top','bottom','left','right']){
 test('原生透明窗口受限时 '+startEdge+' → '+target+' 按鼠标松手边缘切换横竖',async()=>{
  const {widget,area,point}=await setup();
  try{
   widget.edge=startEdge;widget.anchor={x:area.x+640,y:area.y+300};widget.layout();
   const from=widget.mainWindow.getBounds(),offset={x:widget.lastLayout.railLeft,y:widget.lastLayout.railTop};
   const horizontal=startEdge==='top'||startEdge==='bottom';
   const grip={x:widget.anchor.x+(horizontal?26:38),y:widget.anchor.y+(horizontal?35:23)};
   point(grip);widget.mainWindow.messages.get(ENTER_MOVE)?.();
   const to={x:area.x+area.width/2,y:area.y+area.height/2};
   if(target==='top')to.y=area.y+2;if(target==='bottom')to.y=area.y+area.height-2;
   if(target==='left')to.x=area.x+2;if(target==='right')to.x=area.x+area.width-2;
   point(to);
   const desired={...from,x:from.x+to.x-grip.x,y:from.y+to.y-grip.y};
   const constrained={...desired,x:Math.max(area.x,Math.min(area.x+area.width-from.width,desired.x)),y:Math.max(area.y,Math.min(area.y+area.height-from.height,desired.y))};
   widget.mainWindow.emit('will-move',{},constrained);widget.mainWindow.setBounds(constrained);widget.mainWindow.emit('move');
   widget.mainWindow.emit('moved');widget.mainWindow.messages.get(EXIT_MOVE)?.();
   assert.equal(widget.edge,target,'visible grip reaches '+target+' but constrained HWND must not prevent docking');
   const result=widget.snapshot(),isHorizontal=target==='top'||target==='bottom';
   assert.equal(result.orientation,isHorizontal?'horizontal':'vertical');assert.equal(result.side,{top:'down',bottom:'up',left:'right',right:'left'}[target]);
   assert.equal(widget.dragging,false);
   const rail=railSize(target);
   if(target==='left')assert.equal(widget.anchor.x,area.x);
   if(target==='right')assert.equal(widget.anchor.x+rail.width,area.x+area.width);
   if(target==='top')assert.equal(widget.anchor.y,area.y);
   if(target==='bottom')assert.equal(widget.anchor.y+rail.height,area.y+area.height);
   const stable=widget.mainWindow.getBounds(),anchor={...widget.anchor};widget.mainWindow.emit('move');widget.mainWindow.emit('moved');widget.setPanel('volume',{focus:false});widget.setPanel(null);
   assert.deepEqual(widget.mainWindow.getBounds(),stable);assert.deepEqual(widget.anchor,anchor);
  }finally{widget.destroy()}
 });
}
test('原生拖动循环中的 moved 不能提前提交旧方向，退出循环才吸附',async()=>{
 const {widget,area,point}=await setup();
 try{
  widget.edge='left';widget.anchor={x:area.x,y:area.y+320};widget.layout();point({x:widget.anchor.x+38,y:widget.anchor.y+23});
  widget.mainWindow.messages.get(ENTER_MOVE)?.();widget.mainWindow.emit('will-move',{},widget.mainWindow.getBounds());
  point({x:area.x+700,y:area.y+10});widget.mainWindow.emit('moved');
  assert.equal(widget.dragging,true);assert.equal(widget.edge,'left');
  widget.mainWindow.messages.get(EXIT_MOVE)?.();assert.equal(widget.edge,'top');assert.equal(widget.dragging,false);
 }finally{widget.destroy()}
 assert.equal(widget.mainWindow.messages.size,0,'native hooks must be released');
});

test('未进入原生拖拽时，鼠标移到上下边缘不改变已有吸附',async()=>{
 const {widget,area,point}=await setup();try{
  widget.edge='left';widget.layout();const before=widget.mainWindow.getBounds();point({x:area.x+700,y:area.y+1});
  widget.mainWindow.emit('move');widget.mainWindow.emit('moved');assert.equal(widget.edge,'left');assert.deepEqual(widget.mainWindow.getBounds(),before);
 }finally{widget.destroy()}
});
test('拖动到另一显示器时使用松手所在显示器，而不是旧胶囊中心',async()=>{
 const {widget,area,point}=await setup();try{
  const second={x:0,y:40,width:1920,height:1000};widget.screen.getDisplayNearestPoint=p=>({workArea:p.x>=0?second:area});
  widget.edge='top';widget.anchor={x:-800,y:40};widget.layout();point({x:-774,y:75});widget.mainWindow.messages.get(ENTER_MOVE)();
  point({x:1,y:420});widget.mainWindow.messages.get(EXIT_MOVE)();
  assert.equal(widget.edge,'left');assert.equal(widget.anchor.x,second.x);assert.equal(widget.snapshot().orientation,'vertical');
 }finally{widget.destroy()}
});
test('单屏负坐标和角落：鼠标贴上边时优先横向，不被旧竖条左边抢占',async()=>{
 const {widget,area,point}=await setup();try{
  widget.edge='left';widget.anchor={x:area.x,y:area.y+300};widget.layout();point({x:area.x+38,y:widget.anchor.y+23});widget.mainWindow.messages.get(ENTER_MOVE)();
  point({x:area.x+18,y:area.y+1});widget.mainWindow.messages.get(EXIT_MOVE)();assert.equal(widget.edge,'top');assert.equal(widget.snapshot().orientation,'horizontal');
 }finally{widget.destroy()}
});
test('没有原生消息接口时，will-move 的首段位移和后续松手位置仍可吸附',async()=>{
 const {widget,area,point}=await setup();try{
  widget.edge='left';widget.anchor={x:area.x,y:area.y+320};widget.layout();
  const before=widget.mainWindow.getBounds(),start={x:widget.anchor.x+38,y:widget.anchor.y+23};
  const first={x:start.x+20,y:start.y-10};point(first);widget.mainWindow.emit('will-move',{}, {...before,x:before.x+20,y:before.y-10});
  point({x:area.x+600,y:area.y+2});widget.mainWindow.emit('moved');assert.equal(widget.edge,'top');assert.equal(widget.snapshot().orientation,'horizontal');
 }finally{widget.destroy()}
});
