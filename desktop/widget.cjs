const fs = require('node:fs');
const path = require('node:path');
const clamp=(n,min,max)=>Math.max(min,Math.min(max,n));
const PANELS=new Set(['player','volume','chat','visual','queue','settings']);
const same=(a,b)=>a&&b&&['x','y','width','height'].every(k=>a[k]===b[k]);
const EDGES=new Set(['left','right','top','bottom']);
const SNAP_DISTANCE=32;
const WM_ENTERSIZEMOVE=0x0231,WM_EXITSIZEMOVE=0x0232;
const validPoint=point=>point&&Number.isFinite(point.x)&&Number.isFinite(point.y);
// Native transparent bounds are not a UI scale. Keep the original thin rail,
// but constrain every popover to the same small, content-sized desktop card.
const MENU_SIZE=Object.freeze({width:414,height:600});
const CARD_WIDTH=320,CARD_HEIGHT=576;
function railSize(edge){return edge==='top'||edge==='bottom'?{width:352,height:76}:{width:76,height:352}}
function placeAnchor(anchor,area,edge){
  const size=railSize(edge);
  let x=clamp(anchor.x,area.x,area.x+Math.max(0,area.width-size.width));
  let y=clamp(anchor.y,area.y,area.y+Math.max(0,area.height-size.height));
  if(edge==='left')x=area.x;if(edge==='right')x=area.x+Math.max(0,area.width-size.width);
  if(edge==='top')y=area.y;if(edge==='bottom')y=area.y+Math.max(0,area.height-size.height);
  return {x:Math.round(x),y:Math.round(y)};
}
// Anchor coordinates always describe the compact rail, not the enlarged hover/card window.
function snapWidget(anchor,area,previousEdge=null,threshold=SNAP_DISTANCE,pointer=null){
  const before=railSize(previousEdge),cx=anchor.x+before.width/2,cy=anchor.y+before.height/2;
  // Past a screen edge means touching it, not being farther away. Absolute
  // distance rejected fast overshoots, then clamped the rail with edge=null.
  const distance={left:Math.max(0,anchor.x-area.x),right:Math.max(0,area.x+area.width-anchor.x-before.width),top:Math.max(0,anchor.y-area.y),bottom:Math.max(0,area.y+area.height-anchor.y-before.height)};
  const nearby=[...EDGES].filter(edge=>distance[edge]<=threshold).sort((a,b)=>distance[a]-distance[b]||(a===previousEdge?-1:b===previousEdge?1:0));
  // A dragged grip can reach an edge while the larger transparent native
  // window is constrained inside the work area. Prefer the release point.
  let edge=nearby[0]||null;
  if(validPoint(pointer)){
    const d={left:Math.abs(pointer.x-area.x),right:Math.abs(pointer.x-area.x-area.width),top:Math.abs(pointer.y-area.y),bottom:Math.abs(pointer.y-area.y-area.height)};
    const atPointer=[...EDGES].filter(side=>d[side]<=threshold).sort((a,b)=>d[a]-d[b]||(a===previousEdge?-1:b===previousEdge?1:0));
    if(atPointer.length)edge=atPointer[0];
  }
  const after=railSize(edge);
  return {edge,anchor:placeAnchor({x:cx-after.width/2,y:cy-after.height/2},area,edge)};
}
function widgetBounds(anchor,area,expanded,size=MENU_SIZE,hover=false,edge=null){
  edge=EDGES.has(edge)?edge:null;
  const rail=railSize(edge),a=placeAnchor(anchor,area,edge),horizontal=edge==='top'||edge==='bottom';
  const side=horizontal?(edge==='top'?'down':'up'):edge==='right'?'left':edge==='left'?'right':a.x+rail.width/2>area.x+area.width/2?'left':'right';
  let x=a.x,y=a.y,width=rail.width,height=rail.height,cardLeft=0,cardTop=0,cardWidth=0,cardHeight=0;
  if(!expanded){
    if(hover){if(horizontal){height+=58;if(side==='up')y-=58}else{width+=78;if(side==='left')x-=78}}
  }else{
    cardWidth=Math.min(CARD_WIDTH,size.width-94,area.width-(horizontal?24:94));
    cardHeight=Math.min(CARD_HEIGHT-(horizontal?70:0),size.height-24-(horizontal?70:0),area.height-(horizontal?94:24));
    cardWidth=Math.max(1,cardWidth);cardHeight=Math.max(1,cardHeight);
    let cardX,cardY;
    if(horizontal){
      cardX=clamp(a.x+(rail.width-cardWidth)/2,area.x+12,area.x+area.width-cardWidth-12);
      cardY=side==='down'?a.y+rail.height+6:a.y-cardHeight-6;
    }else{
      cardX=side==='right'?a.x+rail.width+6:a.x-cardWidth-6;
      cardY=clamp(a.y+(rail.height-cardHeight)/2,area.y+12,area.y+area.height-cardHeight-12);
    }
    x=Math.min(a.x,cardX-12);y=Math.min(a.y,cardY-12);
    width=Math.max(a.x+rail.width,cardX+cardWidth+12)-x;
    height=Math.max(a.y+rail.height,cardY+cardHeight+12)-y;
    cardLeft=cardX-x;cardTop=cardY-y;
  }
  // Hover expansion also stays inside its display when the rail is free-floating near a corner.
  x=clamp(x,area.x,area.x+Math.max(0,area.width-width));
  y=clamp(y,area.y,area.y+Math.max(0,area.height-height));
  return {x:Math.round(x),y:Math.round(y),width:Math.round(width),height:Math.round(height),railLeft:Math.round(a.x-x),railTop:Math.round(a.y-y),side,edge,orientation:horizontal?'horizontal':'vertical',cardLeft:Math.round(cardLeft),cardTop:Math.round(cardTop),cardWidth:Math.round(cardWidth),cardHeight:Math.round(cardHeight)};
}
// Grow only the transparent drawing surface; rail/card screen coordinates stay fixed.
function burstBounds(layout,area){
  const rail=railSize(layout.edge),padding=64;
  const x=Math.max(area.x,Math.min(layout.x,layout.x+layout.railLeft-padding));
  const y=Math.max(area.y,Math.min(layout.y,layout.y+layout.railTop-padding));
  const right=Math.min(area.x+area.width,Math.max(layout.x+layout.width,layout.x+layout.railLeft+rail.width+padding));
  const bottom=Math.min(area.y+area.height,Math.max(layout.y+layout.height,layout.y+layout.railTop+rail.height+padding));
  const dx=layout.x-x,dy=layout.y-y;
  return {...layout,x,y,width:right-x,height:bottom-y,railLeft:layout.railLeft+dx,railTop:layout.railTop+dy,cardLeft:layout.cardLeft+dx,cardTop:layout.cardTop+dy};
}
// Keep one transparent native surface for the entire menu interaction. Electron
// moves/resizes the HWND before the renderer receives its new CSS offsets; even
// correct final coordinates therefore produced a one-frame jump/crop. Neither
// hovering, switching cards nor the delayed particle cleanup may resize it.
function menuSurfaceBounds(anchor,area,size=MENU_SIZE,edge=null){
  return burstBounds(widgetBounds(anchor,area,true,size,false,edge),area);
}
function lyricDefaultSize(orientation){return orientation==='vertical'?{width:112,height:440}:{width:470,height:76}}
// Manual dimensions drive typography; content-fit dimensions never feed this scale.
function lyricScaleBase(value,fallback){return value&&['width','height'].every(k=>Number.isFinite(value[k])&&value[k]>0&&value[k]<=100000)?{width:value.width,height:value.height}:{width:fallback.width,height:fallback.height}}
function lyricTextScale(size,base){return clamp(Math.min(size.width/base.width,size.height/base.height),.25,8)}
function lyricBounds(position,size,area,orientation='horizontal'){
  const vertical=orientation==='vertical',fallback=lyricDefaultSize(orientation);
  const width=Math.round(clamp(Number.isFinite(size?.width)?size.width:fallback.width,Math.min(vertical?104:240,area.width-16),area.width-16));
  const height=Math.round(clamp(Number.isFinite(size?.height)?size.height:fallback.height,Math.min(vertical?240:76,area.height-16),area.height-16));
  // Leave one DIP for native rounding at fractional Windows display scales.
  // Otherwise a 1098-DIP request can become 1099 and cover the taskbar edge.
  return {x:Math.round(clamp(position?.x??area.x+(area.width-width)/2,area.x+1,area.x+area.width-width-1)),y:Math.round(clamp(position?.y??area.y+area.height-height-20,area.y+1,area.y+area.height-height-1)),width,height};
}
function lyricSettingsBounds(lyrics,area){
  const width=Math.max(1,Math.min(352,area.width-16)),height=Math.max(1,Math.min(620,area.height-16)),gap=8;
  const candidates=[{x:lyrics.x+lyrics.width+gap,y:lyrics.y},{x:lyrics.x-width-gap,y:lyrics.y},{x:lyrics.x,y:lyrics.y-height-gap},{x:lyrics.x,y:lyrics.y+lyrics.height+gap}];
  const fits=p=>p.x>=area.x+8&&p.y>=area.y+8&&p.x+width<=area.x+area.width-8&&p.y+height<=area.y+area.height-8;
  const point=candidates.find(fits)||candidates[2];
  return {x:Math.round(clamp(point.x,area.x+8,area.x+area.width-width-8)),y:Math.round(clamp(point.y,area.y+8,area.y+area.height-height-8)),width,height};
}
function floatOptions(extra={}){
  return {frame:false,transparent:true,backgroundColor:'#00000000',hasShadow:false,alwaysOnTop:true,skipTaskbar:true,resizable:false,minimizable:false,maximizable:false,fullscreenable:false,show:false,autoHideMenuBar:true,...extra};
}
class DesktopWidget {
  constructor({mainWindow,BrowserWindow,screen,ipcMain,app,session,origin}){
    Object.assign(this,{mainWindow,BrowserWindow,screen,ipcMain,app,session,origin});
    this.stateFile=path.join(app.getPath('userData'),'widget-window.json');
    let saved={};try{saved=JSON.parse(fs.readFileSync(this.stateFile,'utf8'))}catch{}
    const area=screen.getPrimaryDisplay().workArea;
    this.anchor={x:Number.isFinite(saved.x)?saved.x:area.x+20,y:Number.isFinite(saved.y)?saved.y:area.y+Math.round((area.height-352)/2)};
    this.edge=EDGES.has(saved.edge)?saved.edge:null;
    if(!EDGES.has(saved.edge)){const initial=snapWidget(this.anchor,area);this.anchor=initial.anchor;this.edge=initial.edge}
    const orientation=saved.lyrics?.orientation==='vertical'?'vertical':'horizontal';
    this.dockLayouts={};for(const key of ['horizontal','vertical']){const value=saved.lyrics?.layouts?.[key];if(value&&['x','y','width','height'].every(k=>Number.isFinite(value[k])))this.dockLayouts[key]={x:value.x,y:value.y,width:value.width,height:value.height}}
    const fallback=lyricDefaultSize(orientation);
    this.dockPosition=saved.lyrics&&Number.isFinite(saved.lyrics.x)&&Number.isFinite(saved.lyrics.y)?{x:saved.lyrics.x,y:saved.lyrics.y}:null;
    this.dockSize={width:Number.isFinite(saved.lyrics?.width)?saved.lyrics.width:fallback.width,height:Number.isFinite(saved.lyrics?.height)?saved.lyrics.height:fallback.height};
    this.dockScaleBases={};for(const key of ['horizontal','vertical']){
      const previous=this.dockLayouts[key]||(key===orientation?this.dockSize:lyricDefaultSize(key));
      this.dockScaleBases[key]=lyricScaleBase(saved.lyrics?.scaleBases?.[key],lyricScaleBase(previous,lyricDefaultSize(key)));
    }
    this.panel=null;this.size=MENU_SIZE;this.userHidden=false;this.ignoring=false;
    this.lyrics={current:'把此刻，交给一首歌',next:'播放后自动获取歌词',levels:[0,0,0],visible:saved.lyrics?.visible!==false,frameless:false,orientation};
    this.styleReady=import('../pwa/lyric-style.js').then(module=>{this.normalizeLyricStyle=module.normalizeLyricStyle;this.lyrics.style=module.normalizeLyricStyle();});
    this.bindIPC();this.layout();
    this.onWillMove=(_event,bounds)=>this.beginMove(bounds);
    this.onNativeMove=()=>this.onMove();
    this.onNativeMoved=()=>{if(this.dragging&&!this.nativeMoveLoop)this.finishMove()};
    mainWindow.on('will-move',this.onWillMove);
    mainWindow.on('move',this.onNativeMove);
    mainWindow.on('moved',this.onNativeMoved);
    // Bracket the entire Windows drag, not individual queued move events.
    if(typeof mainWindow.hookWindowMessage==='function'){
      mainWindow.hookWindowMessage(WM_ENTERSIZEMOVE,()=>{if(this.beginMove())this.nativeMoveLoop=true});
      mainWindow.hookWindowMessage(WM_EXITSIZEMOVE,()=>{this.nativeMoveLoop=false;this.finishMove()});
      this.moveMessagesHooked=true;
    }
    mainWindow.webContents.on('did-finish-load',()=>this.emitLayout());
    this.onEnterFullScreen=()=>{this.fullScreenTransition=false;if(this.immersive)this.layout()};
    this.onLeaveFullScreen=()=>{
      this.fullScreenTransition=false;this.immersive=false;mainWindow.setFullScreenable(false);this.layout();
      if(!this.userHidden&&this.lyrics.visible)this.lyricsWindow?.showInactive();
    };
    mainWindow.on('enter-full-screen',this.onEnterFullScreen);mainWindow.on('leave-full-screen',this.onLeaveFullScreen);
    this.onDisplay=()=>{this.layout();this.placeLyrics();this.emitLyrics();};screen.on('display-metrics-changed',this.onDisplay);screen.on('display-removed',this.onDisplay);
    this.ready=this.createLyrics();
  }
  valid(event,window=this.mainWindow){return event.sender===window?.webContents&&event.senderFrame?.url.startsWith(this.origin+'/')}
  bindIPC(){
    const ipc=this.ipcMain;
    ipc.handle('widget:panel',(e,name,options)=>{if(!this.valid(e))return null;return this.setPanel(name,{focus:options?.focus!==false})});
    ipc.handle('widget:immersive',(e,on)=>this.valid(e)&&typeof on==='boolean'?this.setImmersive(on):null);
    ipc.on('widget:hover',(e,hover)=>{if(this.valid(e)&&typeof hover==='boolean')this.hover=hover});
    ipc.handle('widget:entry-burst',e=>this.valid(e)?this.reserveEntryBurst():null);
    ipc.handle('widget:state',e=>this.valid(e)?this.snapshot():null);
    ipc.on('widget:passthrough',(e,ignore)=>{if(this.valid(e)&&typeof ignore==='boolean')this.ignore(ignore)});
    ipc.on('widget:lyrics',(e,data)=>{if(this.valid(e))this.updateLyrics(data)});
    ipc.on('widget:lyrics-reset',e=>{if(this.valid(e))this.resetLyrics()});
    ipc.on('widget:lyrics-gesture',(e,data)=>{if(!this.valid(e,this.lyricsWindow)||!data)return;if(data.phase==='start')this.beginLyricsGesture(data);else if(data.phase==='move')this.updateLyricsGesture(data);else if(data.phase==='end')this.endLyricsGesture(data)});
    ipc.handle('widget:lyrics-resize',(e,size)=>this.valid(e,this.lyricsWindow)?this.resizeLyrics(size):null);
    ipc.handle('widget:lyrics-fit',(e,size)=>this.valid(e,this.lyricsWindow)?this.fitLyrics(size):null);
    ipc.handle('widget:lyrics-state',e=>this.valid(e,this.lyricsWindow)||this.valid(e,this.lyricsSettingsWindow)?this.lyricsSnapshot():null);
    ipc.handle('widget:lyrics-configure',(e,patch)=>this.valid(e,this.lyricsSettingsWindow)?this.configureLyrics(patch):null);
    ipc.on('widget:lyrics-action',(e,action)=>{
      const editor=this.valid(e,this.lyricsSettingsWindow);
      if(!this.valid(e,this.lyricsWindow)&&!editor)return;
      if(action==='settings-close'&&editor){this.closeLyricsSettings();return}
      if(action==='settings'&&!editor){this.openLyricsSettings().catch(error=>console.error('歌词设置打开失败:',error.message));return}
      if(action==='close')this.setLyricsVisible(false);
      if(action==='orientation')this.setLyricsOrientation(this.lyrics.orientation==='vertical'?'horizontal':'vertical');
      if(action==='reset-size'){this.dockSize=lyricDefaultSize(this.lyrics.orientation);this.dockScaleBases[this.lyrics.orientation]={...this.dockSize};this.placeLyrics();this.saveSoon();this.emitLyrics()}
      if(action==='visual'){this.show();this.mainWindow.webContents.send('player:action','visual')}
      if(action==='style'){this.lyrics.frameless=!this.lyrics.frameless;this.emitLyrics();this.mainWindow.webContents.send('widget:lyrics-style',this.lyrics.frameless)}
    });
  }
  area(){const r=railSize(this.edge);return this.screen.getDisplayNearestPoint({x:Math.round(this.anchor.x+r.width/2),y:Math.round(this.anchor.y+r.height/2)}).workArea}
  layout(preservePassthrough=false){
    if(this.immersive){
      const rail=railSize(this.edge),display=this.screen.getDisplayNearestPoint({x:Math.round(this.anchor.x+rail.width/2),y:Math.round(this.anchor.y+rail.height/2)});
      this.expected={...display.bounds};this.lastLayout={...display.bounds,railLeft:0,railTop:0,cardLeft:0,cardTop:0,cardWidth:display.bounds.width,cardHeight:display.bounds.height,edge:this.edge,side:'right',orientation:'vertical'};
      if(!same(this.mainWindow.getBounds(),display.bounds))this.mainWindow.setBounds(display.bounds);
      this.ignore(false);this.emitLayout();return this.snapshot();
    }
    // Hover/panel IPC may arrive during a native drag. Keep its starting surface
    // and rail offsets until release; reapplying the old edge would undo the drag.
    if(this.dragging){this.emitLayout();return this.snapshot()}
    const area=this.area();this.anchor=placeAnchor(this.anchor,area,this.edge);
    const layout=menuSurfaceBounds(this.anchor,area,this.size,this.edge);
    this.lastLayout=layout;this.expected={x:layout.x,y:layout.y,width:layout.width,height:layout.height};
    if(!same(this.mainWindow.getBounds(),this.expected))this.mainWindow.setBounds(this.expected);this.mainWindow.setAlwaysOnTop(true,'floating');this.mainWindow.setSkipTaskbar(true);if(!preservePassthrough)this.ignore(false);this.emitLayout();return this.snapshot();
  }
  reserveEntryBurst(){
    if(this.immersive||this.userHidden)return null;
    clearTimeout(this.entryBurstTimer);this.entryBurst=true;
    this.entryBurstTimer=setTimeout(()=>{this.entryBurst=false;this.entryBurstTimer=null},800);
    this.entryBurstTimer.unref?.();return this.snapshot();
  }
  setPanel(name,{focus=true}={}){if(name!==null&&!PANELS.has(name))return this.snapshot();if(this.immersive&&name!=='visual')this.setImmersive(false);this.panel=name;const result=this.layout();if(name&&focus&&this.mainWindow.isVisible())this.mainWindow.focus();return result}
  snapshot(){return {...this.lastLayout,workArea:this.area(),panel:this.panel,immersive:Boolean(this.immersive),lyricsVisible:this.lyrics.visible,lyricsOrientation:this.lyrics.orientation,clickThrough:this.ignoring,lyricsBounds:this.lyricsWindow?.getBounds()||null}}
  emitLayout(){if(!this.mainWindow.isDestroyed())this.mainWindow.webContents.send('widget:layout',this.snapshot())}
  ignore(value){if(this.immersive||this.dragging)value=false;if(this.ignoring===value)return;this.ignoring=value;this.mainWindow.setIgnoreMouseEvents(value,{forward:true})}
  cursorPoint(){const point=this.screen.getCursorScreenPoint?.();return validPoint(point)?{x:point.x,y:point.y}:null}
  beginMove(proposed){
    if(this.immersive||this.userHidden||this.fullScreenTransition||this.mainWindow.isFullScreen?.())return false;
    if(!this.dragging){
      this.dragOffset={x:this.lastLayout?.railLeft||0,y:this.lastLayout?.railTop||0};
      const point=this.cursorPoint(),bounds=this.mainWindow.getBounds();
      // Without enter/exit messages, undo the first proposed cursor movement
      // so will-move and the native-loop path use the same grab-point origin.
      if(point&&validPoint(proposed)){point.x-=proposed.x-bounds.x;point.y-=proposed.y-bounds.y}
      this.dragOrigin=point?{point,anchor:{...this.anchor}}:null;
      this.dragging=true;this.ignore(false);
    }
    return true;
  }
  onMove(){
    // Only an actual native drag (will-move) can update the saved anchor.
    if(!this.dragging||this.immersive||this.fullScreenTransition||this.mainWindow.isFullScreen?.())return;
    const b=this.mainWindow.getBounds();if(same(b,this.expected))return;
    const offset=this.dragOffset||{x:this.lastLayout?.railLeft||0,y:this.lastLayout?.railTop||0};
    this.anchor={x:b.x+offset.x,y:b.y+offset.y};
    this.expected=b;this.saveSoon();
  }
  finishMove(){
    if(!this.dragging)return;
    // The final queued move need not precede moved. Read native bounds while
    // the drag guard is still active so snapping never uses the previous frame.
    this.onMove();
    const point=this.cursorPoint(),origin=this.dragOrigin;
    const anchor=point&&origin?{x:origin.anchor.x+point.x-origin.point.x,y:origin.anchor.y+point.y-origin.point.y}:this.anchor;
    this.dragging=false;this.nativeMoveLoop=false;this.dragOffset=null;this.dragOrigin=null;
    if(this.immersive||this.fullScreenTransition||this.userHidden)return;
    const area=point&&origin?this.screen.getDisplayNearestPoint(point).workArea:this.area();
    const snapped=snapWidget(anchor,area,this.edge,SNAP_DISTANCE,origin?point:null);
    this.anchor=snapped.anchor;this.edge=snapped.edge;this.hover=false;this.layout();this.saveSoon();
  }
  saveSoon(){clearTimeout(this.saveTimer);this.saveTimer=setTimeout(()=>this.save(),250)}
  rememberLyricsLayout(){if(this.dockPosition)this.dockLayouts[this.lyrics.orientation]={...this.dockPosition,...this.dockSize}}
  save(){this.rememberLyricsLayout();try{fs.writeFileSync(this.stateFile,JSON.stringify({...this.anchor,edge:this.edge,lyrics:{...this.dockPosition,...this.dockSize,visible:this.lyrics.visible,orientation:this.lyrics.orientation,layouts:this.dockLayouts,scaleBases:this.dockScaleBases}}))}catch{}}
  async createLyrics(){
    await this.styleReady;
    // A native owned window stays above its owner even when chat takes focus.
    // Equal always-on-top levels alone let the transparent main window eat lyric clicks.
    this.lyricsWindow=new this.BrowserWindow(floatOptions({parent:this.mainWindow,title:'Claudio 悬浮歌词',width:470,height:76,focusable:false,webPreferences:{preload:path.join(__dirname,'lyrics-preload.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:true,webSecurity:true,backgroundThrottling:false,session:this.session}}));
    this.placeLyrics();
    this.lyricsWindow.on('move',()=>{const b=this.lyricsWindow.getBounds();if(!same(b,this.expectedDock)){this.dockPosition={x:b.x,y:b.y};this.saveSoon()}});
    this.lyricsWindow.webContents.setWindowOpenHandler(()=>({action:'deny'}));
    this.lyricsWindow.webContents.on('will-navigate',(event,url)=>{if(url!==this.origin+'/desktop-lyrics.html')event.preventDefault()});
    await this.lyricsWindow.loadURL(this.origin+'/desktop-lyrics.html');this.emitLyrics();if(!this.userHidden&&this.lyrics.visible&&!this.immersive)this.lyricsWindow.showInactive();
  }
  async openLyricsSettings(){
    if(this.userHidden||this.immersive||!this.lyrics.visible||!this.lyricsWindow||this.lyricsWindow.isDestroyed())return;
    if(this.lyricsSettingsWindow&&!this.lyricsSettingsWindow.isDestroyed()){if(!this.lyricsSettingsWindow.webContents.isLoading()){this.lyricsSettingsWindow.show();this.lyricsSettingsWindow.focus()}return}
    this.endLyricsGesture({cancel:true});
    const window=new this.BrowserWindow(floatOptions({...lyricSettingsBounds(this.lyricsWindow.getBounds(),this.lyricsArea()),parent:this.lyricsWindow,title:'Claudio · 歌词设置',focusable:true,webPreferences:{preload:path.join(__dirname,'lyrics-preload.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:true,webSecurity:true,backgroundThrottling:false,session:this.session}}));
    this.lyricsSettingsWindow=window;
    window.webContents.setWindowOpenHandler(()=>({action:'deny'}));
    window.webContents.on('will-navigate',(event,url)=>{if(url!==this.origin+'/desktop-lyrics-settings.html')event.preventDefault()});
    window.on('closed',()=>{if(this.lyricsSettingsWindow===window){this.lyricsSettingsWindow=null;this.emitLyrics()}});
    try{await window.loadURL(this.origin+'/desktop-lyrics-settings.html')}catch(error){if(!window.isDestroyed())window.close();throw error}
    if(window.isDestroyed())return;
    this.emitLyrics();window.show();window.focus();
  }
  closeLyricsSettings(){if(this.lyricsSettingsWindow&&!this.lyricsSettingsWindow.isDestroyed())this.lyricsSettingsWindow.close()}
  async configureLyrics(patch){
    if(!patch||typeof patch!=='object'||Array.isArray(patch))return null;
    await this.styleReady;
    if(patch.style&&typeof patch.style==='object')this.lyrics.style=this.normalizeLyricStyle(patch.style);
    if(typeof patch.frameless==='boolean')this.lyrics.frameless=patch.frameless;
    if(['horizontal','vertical'].includes(patch.orientation))this.setLyricsOrientation(patch.orientation);
    const appearance={style:this.lyrics.style,frameless:this.lyrics.frameless};
    // Existing HUD preferences remain the sole appearance store. Do not bounce
    // this update back into the native IPC queue with an older renderer value.
    this.mainWindow.webContents.send('widget:lyrics-appearance',appearance);
    this.emitLyrics();return this.lyricsSnapshot();
  }
  lyricsArea(){return this.dockPosition?this.screen.getDisplayNearestPoint(this.dockPosition).workArea:this.area()}
  placeLyrics(size=this.dockSize){
    if(!this.lyricsWindow||this.lyricsWindow.isDestroyed())return null;
    this.expectedDock=lyricBounds(this.dockPosition,size,this.lyricsArea(),this.lyrics.orientation);
    if(!same(this.lyricsWindow.getBounds(),this.expectedDock))this.lyricsWindow.setBounds(this.expectedDock);
    this.lyricsWindow.setAlwaysOnTop(true,'floating');this.lyricsWindow.setSkipTaskbar(true);return this.expectedDock;
  }
  beginLyricsGesture(data){
    if(this.lyricGesture||!data||!['move','resize'].includes(data.kind)||!Number.isInteger(data.pointerId)||data.pointerId<0||!this.lyricsWindow?.isVisible()||this.userHidden||this.immersive)return false;
    const point=this.screen.getCursorScreenPoint();if(!Number.isFinite(point.x)||!Number.isFinite(point.y))return false;
    const bounds=this.lyricsWindow.getBounds();
    this.lyricGesture={kind:data.kind,pointerId:data.pointerId,point:{...point},bounds,scaleBase:data.kind==='resize'?this.resizeScaleBase(bounds):null,moved:false};return true;
  }
  updateLyricsGesture(data){
    const gesture=this.lyricGesture;if(!gesture||data?.pointerId!==gesture.pointerId)return false;
    const point=this.screen.getCursorScreenPoint();if(!Number.isFinite(point.x)||!Number.isFinite(point.y))return false;
    const dx=point.x-gesture.point.x,dy=point.y-gesture.point.y;
    if(!gesture.moved&&Math.hypot(dx,dy)<3)return false;gesture.moved=true;
    const b=gesture.bounds,position=gesture.kind==='move'?{x:b.x+dx,y:b.y+dy}:{x:b.x,y:b.y};
    const size=gesture.kind==='resize'?{width:b.width+dx,height:b.height+dy}:{width:b.width,height:b.height};
    const area=this.screen.getDisplayNearestPoint(gesture.kind==='move'?point:position).workArea;
    const next=lyricBounds(position,size,area,this.lyrics.orientation);this.expectedDock=next;this.dockPosition={x:next.x,y:next.y};
    if(gesture.kind==='resize'){this.dockSize={width:next.width,height:next.height};this.dockScaleBases[this.lyrics.orientation]=gesture.scaleBase;}
    if(!same(this.lyricsWindow.getBounds(),next))this.lyricsWindow.setBounds(next);
    if(gesture.kind==='resize')this.emitLyrics();return true;
  }
  endLyricsGesture(data={}){
    const gesture=this.lyricGesture;if(!gesture||(data.pointerId!==undefined&&data.pointerId!==gesture.pointerId))return false;
    if(!data.cancel)this.updateLyricsGesture({pointerId:gesture.pointerId});this.lyricGesture=null;
    const pending=this.pendingLyricFit;this.pendingLyricFit=null;if(pending&&gesture.kind!=='resize')this.fitLyrics(pending);if(gesture.moved)this.saveSoon();return true;
  }
  lyricsSnapshot(){
    const manual=lyricBounds(null,this.dockSize,this.lyricsArea(),this.lyrics.orientation);
    return {...this.lyrics,settingsOpen:Boolean(this.lyricsSettingsWindow&&!this.lyricsSettingsWindow.isDestroyed()),textScale:lyricTextScale(manual,this.dockScaleBases[this.lyrics.orientation])};
  }
  resizeScaleBase(bounds){
    const manual=lyricBounds(null,this.dockSize,this.lyricsArea(),this.lyrics.orientation);
    // Start a drag from the visible long-line window without a first-frame font jump.
    if(Math.abs(bounds.width-manual.width)>1||Math.abs(bounds.height-manual.height)>1){
      const scale=this.lyricsSnapshot().textScale;return {width:bounds.width/scale,height:bounds.height/scale};
    }
    return {...this.dockScaleBases[this.lyrics.orientation]};
  }
  resizeLyrics(size){
    if(!size||!Number.isFinite(size.width)||!Number.isFinite(size.height))return this.expectedDock;
    const current=this.lyricsWindow.getBounds();this.dockPosition={x:current.x,y:current.y};
    const next=lyricBounds(this.dockPosition,size,this.lyricsArea(),this.lyrics.orientation);
    this.dockScaleBases[this.lyrics.orientation]=this.resizeScaleBase(current);this.dockSize={width:next.width,height:next.height};
    const result=this.placeLyrics();this.saveSoon();this.emitLyrics();return result;
  }
  fitLyrics(size){
    if(this.lyricGesture){this.pendingLyricFit=size;return this.expectedDock}
    if(!size||!Number.isFinite(size.width)||!Number.isFinite(size.height))return this.expectedDock;
    const vertical=this.lyrics.orientation==='vertical',auto=this.lyrics.style?.autoWidth!==false;
    return this.placeLyrics({width:(!vertical&&!auto)?this.dockSize.width:Math.max(this.dockSize.width,size.width),height:(vertical&&!auto)?this.dockSize.height:Math.max(this.dockSize.height,size.height)});
  }
  updateLyrics(data){
    if(!data||typeof data!=='object')return;
    if(typeof data.current==='string')this.lyrics.current=data.current.slice(0,300);
    if(typeof data.next==='string')this.lyrics.next=data.next.slice(0,300);
    if(typeof data.visible==='boolean'&&data.visible!==this.lyrics.visible)this.setLyricsVisible(data.visible);
    if(typeof data.orientation==='string')this.setLyricsOrientation(data.orientation);
    if(typeof data.frameless==='boolean')this.lyrics.frameless=data.frameless;
    if(Array.isArray(data.levels))this.lyrics.levels=[0,1,2].map(i=>Number.isFinite(data.levels[i])?clamp(data.levels[i],0,1):0);
    if(data.style&&typeof data.style==='object'){const requested=data.style;this.styleReady.then(()=>{this.lyrics.style=this.normalizeLyricStyle(requested);this.emitLyrics()})}
    this.emitLyrics();if(this.lyricsWindow&&!this.lyricsWindow.isDestroyed()){if(this.userHidden||this.immersive||!this.lyrics.visible)this.lyricsWindow.hide();else if(!this.lyricsWindow.isVisible())this.lyricsWindow.showInactive()}
  }
  setImmersive(on){
    if(Boolean(this.immersive)===on)return this.snapshot();
    this.immersive=on;this.fullScreenTransition=true;this.hover=false;this.dragging=false;this.nativeMoveLoop=false;this.dragOrigin=null;this.dragOffset=null;
    if(on){
      this.closeLyricsSettings();this.panel='visual';this.lyricsWindow?.hide();this.mainWindow.setFullScreenable(true);
      // Enter before changing bounds so Electron retains the real floating-window restore bounds.
      // On Windows transparent windows emit native fullscreen events but isFullScreen() stays false.
      this.mainWindow.setFullScreen(true);this.layout();this.mainWindow.show();this.mainWindow.focus();
    }else{
      // Native move events during restoration must not overwrite the saved rail anchor.
      this.mainWindow.setFullScreen(false);this.layout();
      if(!this.userHidden&&this.lyrics.visible)this.lyricsWindow?.showInactive();
    }
    this.emitLayout();return this.snapshot();
  }
  setLyricsOrientation(orientation){
    if(!['horizontal','vertical'].includes(orientation)||orientation===this.lyrics.orientation)return;
    this.endLyricsGesture({cancel:true});
    const current=this.lyricsWindow?.getBounds();if(current)this.dockPosition={x:current.x,y:current.y};this.rememberLyricsLayout();
    const saved=this.dockLayouts[orientation],size=saved||lyricDefaultSize(orientation);
    this.dockSize={width:size.width,height:size.height};
    this.dockPosition=saved?{x:saved.x,y:saved.y}:current?{x:Math.round(current.x+(current.width-size.width)/2),y:Math.round(current.y+(current.height-size.height)/2)}:null;
    this.lyrics.orientation=orientation;this.placeLyrics();this.saveSoon();this.emitLyrics();this.emitLayout();
  }
  setLyricsVisible(visible){
    if(!visible){this.closeLyricsSettings();this.endLyricsGesture({cancel:true})}
    this.lyrics.visible=Boolean(visible);this.saveSoon();
    if(this.lyricsWindow&&!this.lyricsWindow.isDestroyed()){
      if(this.lyrics.visible&&!this.userHidden&&!this.immersive)this.lyricsWindow.showInactive();else this.lyricsWindow.hide();
    }
    this.emitLyrics();this.mainWindow.webContents.send('widget:lyrics-visibility',this.lyrics.visible);this.emitLayout();
  }
  emitLyrics(){for(const window of [this.lyricsWindow,this.lyricsSettingsWindow])if(window&&!window.isDestroyed())window.webContents.send('widget:lyrics-update',this.lyricsSnapshot())}
  resetLyrics(){this.dockPosition=null;this.placeLyrics();this.saveSoon()}
  show(){this.userHidden=false;this.mainWindow.setSkipTaskbar(true);if(this.mainWindow.isMinimized())this.mainWindow.restore();this.mainWindow.showInactive();if(this.panel)this.mainWindow.focus();if(this.lyricsWindow&&this.lyrics.visible&&!this.immersive)this.lyricsWindow.showInactive()}
  hide(){this.closeLyricsSettings();this.endLyricsGesture({cancel:true});this.userHidden=true;if(this.immersive)this.setImmersive(false);this.mainWindow.hide();this.lyricsWindow?.hide()}
  destroy(){
    this.closeLyricsSettings();
    if(this.moveMessagesHooked&&!this.mainWindow.isDestroyed()){this.mainWindow.unhookWindowMessage(WM_ENTERSIZEMOVE);this.mainWindow.unhookWindowMessage(WM_EXITSIZEMOVE);this.moveMessagesHooked=false}
    this.mainWindow.removeListener('will-move',this.onWillMove);this.mainWindow.removeListener('move',this.onNativeMove);this.mainWindow.removeListener('moved',this.onNativeMoved);
    clearTimeout(this.entryBurstTimer);this.endLyricsGesture({cancel:true});clearTimeout(this.saveTimer);this.mainWindow.removeListener('enter-full-screen',this.onEnterFullScreen);this.mainWindow.removeListener('leave-full-screen',this.onLeaveFullScreen);this.save();this.screen.removeListener('display-metrics-changed',this.onDisplay);this.screen.removeListener('display-removed',this.onDisplay);for(const name of ['widget:entry-burst','widget:panel','widget:immersive','widget:state','widget:lyrics-state','widget:lyrics-configure','widget:lyrics-resize','widget:lyrics-fit'])this.ipcMain.removeHandler(name);for(const name of ['widget:hover','widget:passthrough','widget:lyrics','widget:lyrics-reset','widget:lyrics-action','widget:lyrics-gesture'])this.ipcMain.removeAllListeners(name);if(this.lyricsWindow&&!this.lyricsWindow.isDestroyed())this.lyricsWindow.destroy()}
}
module.exports={DesktopWidget,burstBounds,menuSurfaceBounds,widgetBounds,snapWidget,railSize,lyricBounds,lyricSettingsBounds,floatOptions};

