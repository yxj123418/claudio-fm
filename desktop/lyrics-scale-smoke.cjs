const fs=require('node:fs'),path=require('node:path');
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
exports.testLyricsScale=async function({widget,check,out}){
 const native=code=>widget.lyricsWindow.webContents.executeJavaScript(code,true),win=widget.lyricsWindow;
 const original={lyrics:{...widget.lyrics},size:{...widget.dockSize},position:widget.dockPosition&&{...widget.dockPosition},layouts:structuredClone(widget.dockLayouts),bases:structuredClone(widget.dockScaleBases)};
 const update=widget.updateLyrics,screen=widget.screen;let pointer={x:0,y:0};
 const ready=async predicate=>{for(let i=0;i<100;i++){if(await predicate())return;await delay(40)}throw Error('歌词缩放未就绪')};
 const read=()=>native("(()=>{const c=document.getElementById('desktop-lyric-current'),n=document.getElementById('desktop-lyric-next'),s=getComputedStyle(c),f=c.querySelector('.lyric-fill');return {font:parseFloat(s.fontSize),next:parseFloat(getComputedStyle(n).fontSize),scale:Number(document.body.dataset.lyricScale),transform:s.transform,stroke:c.style.getPropertyValue('--lyric-stroke-width'),mode:c.dataset.lyricMode,text:c.textContent,width:innerWidth,height:innerHeight,first:f.getBoundingClientRect().left,tools:[...document.querySelectorAll('.lyric-tools button')].map(b=>b.getBoundingClientRect().height)}})()");
 const reset=async orientation=>{
  widget.setLyricsOrientation(orientation);widget.ipcMain.emit('widget:lyrics-action',{sender:win.webContents,senderFrame:{url:widget.origin+'/desktop-lyrics.html'}},'reset-size');
  const area=widget.lyricsArea();widget.dockPosition={x:area.x+30,y:area.y+30};widget.placeLyrics();widget.emitLyrics();
  await ready(async()=>await native('document.body.dataset.orientation')===orientation&&(await read()).scale===1);await delay(120);
 };
 const drag=async(width,height)=>{
  const before=win.getBounds(),p=await native("(()=>{const r=document.getElementById('lyrics-resize').getBoundingClientRect();return {x:Math.round(r.left+r.width/2),y:Math.round(r.top+r.height/2)}})()");
  pointer={x:before.x+p.x,y:before.y+p.y};win.webContents.sendInputEvent({type:'mouseDown',button:'left',clickCount:1,...p});await ready(()=>widget.lyricGesture?.kind==='resize');
  pointer.x+=width-before.width;pointer.y+=height-before.height;win.webContents.sendInputEvent({type:'mouseMove',x:p.x+width-before.width,y:p.y+height-before.height});
  await ready(()=>widget.dockSize.width===width&&widget.dockSize.height===height);await ready(async()=>Math.abs((await read()).scale-widget.lyricsSnapshot().textScale)<1e-6);
  const during=await read();win.webContents.sendInputEvent({type:'mouseUp',button:'left',clickCount:1,x:p.x+width-before.width,y:p.y+height-before.height});await ready(()=>!widget.lyricGesture);await delay(200);return during;
 };
 try{
  widget.updateLyrics=function(data){const safe={...data};for(const key of ['current','next','style','orientation','frameless'])delete safe[key];return update.call(this,safe)};
  widget.screen=new Proxy(screen,{get(target,key){if(key==='getCursorScreenPoint')return()=>({...pointer});const value=Reflect.get(target,key);return typeof value==='function'?value.bind(target):value}});
  widget.setLyricsVisible(true);update.call(widget,{current:'此刻听见光',next:'下一句继续',style:{...widget.lyrics.style,fontSize:18,mode:'gradient',strokeWidth:.5}});
  await reset('horizontal');const base=await read();
  const grown=await drag(705,114);check('横排拉大时文字在松手前实时等比放大，下一句同步',Math.abs(grown.font-base.font*1.5)<.05&&Math.abs(grown.next-base.next*1.5)<.05);
  check('歌词缩放不拉扁字形，不放大工具按钮和细描边',grown.transform==='none'&&grown.stroke==='0.5px'&&grown.mode==='gradient'&&grown.tools.every((h,i)=>h===base.tools[i]));
  fs.writeFileSync(path.join(path.dirname(out),'lyrics-scale-horizontal.png'),(await win.webContents.capturePage()).toPNG());
  await drag(329,76);const shrunk=await read();check('拉小歌词窗同步缩小文字而不是仅裁剪窗口',Math.abs(shrunk.font-base.font*.7)<.05&&Math.abs(shrunk.next-base.next*.7)<.05);
  await drag(470,76);const restored=await read();check('反复放大缩小后回到原大小无累积字体漂移',Math.abs(restored.font-base.font)<.05);
  const stableScale=restored.scale;update.call(widget,{current:'这是一句用于检查自动延长窗口不会反过来放大字体的真实长句歌词'.repeat(6),next:'下一句'});await delay(450);const long=await read();await delay(500);const settled=await read();
  check('长句自动扩窗保持字号，布局稳定无缩放反馈循环',long.scale===stableScale&&settled.font===long.font&&settled.width===long.width&&settled.height===long.height);
  update.call(widget,{current:'此刻听见光',next:'下一句继续'});await delay(250);
  await reset('vertical');const vertical=await read(),verticalGrown=await drag(140,550);
  check('竖排歌词也随宽高等比放大，保持真实竖排',Math.abs(verticalGrown.font-vertical.font*1.25)<.05&&await native("getComputedStyle(document.getElementById('desktop-lyric-current')).writingMode==='vertical-rl'"));
  fs.writeFileSync(path.join(path.dirname(out),'lyrics-scale-vertical.png'),(await win.webContents.capturePage()).toPNG());
  widget.setLyricsOrientation('horizontal');await ready(async()=>Math.abs((await read()).font-base.font)<.05);
  widget.setLyricsOrientation('vertical');await ready(async()=>Math.abs((await read()).font-verticalGrown.font)<.05);
  check('切换横竖排各自恢复已调整字号',Math.abs((await read()).font-verticalGrown.font)<.05);
  widget.save();const saved=JSON.parse(fs.readFileSync(widget.stateFile,'utf8'));check('窗口缩放参考与各方向大小持久保存',saved.lyrics.scaleBases.vertical.width===112&&saved.lyrics.layouts.vertical.width===140);
  fs.writeFileSync(path.join(path.dirname(out),'lyrics-scale-state.json'),JSON.stringify({base,grown,shrunk,restored,long,settled,vertical,verticalGrown},null,2));
 }finally{
  if(widget.lyricGesture)widget.endLyricsGesture({cancel:true});widget.screen=screen;widget.updateLyrics=update;
  widget.lyrics=original.lyrics;widget.dockSize=original.size;widget.dockPosition=original.position;widget.dockLayouts=original.layouts;widget.dockScaleBases=original.bases;widget.placeLyrics();widget.emitLyrics();widget.emitLayout();widget.save();await delay(200);
 }
};
