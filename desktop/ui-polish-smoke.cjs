const fs=require('node:fs'),path=require('node:path');
exports.createChecks=({js,check,out,mainWindow,capture,widget})=>({
 async parkPanel(){const point=await js("(()=>{const r=document.getElementById('popout-card').getBoundingClientRect();return{x:Math.round(r.left+r.width/2),y:Math.round(r.top+Math.min(60,r.height/2))}})()");mainWindow.webContents.sendInputEvent({type:'mouseMove',...point});return point},
 async resizePanel(width,height){
  if(!widget.panel)throw Error('响应式检查前需要展开面板');
  await this.parkPanel();
  // Use the same bounds API as the non-resizable transparent desktop host.
  mainWindow.setBounds({...mainWindow.getBounds(),width,height});
  await js("new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))");
  await this.parkPanel();
 },
 async capsule(){
  await js("window.__qaHoverInput=[];window.__qaHoverListen=e=>{window.__qaHoverInput.push({type:e.type,target:e.target.id||e.target.className,x:e.clientX,y:e.clientY,sx:e.screenX,sy:e.screenY,wx:screenX,wy:screenY});window.__qaHoverInput=window.__qaHoverInput.slice(-30)};for(const t of ['mousemove','pointermove','mouseenter','mouseleave'])document.addEventListener(t,window.__qaHoverListen,true)");
  const tick=()=>js("new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))");
  const until=async predicate=>{for(let i=0;i<60;i++){if(await predicate())return;await new Promise(r=>setTimeout(r,20))}throw Error('Hover state did not settle')};
  mainWindow.focus();mainWindow.webContents.sendInputEvent({type:'mouseMove',x:1,y:1});await tick();
  await js("document.querySelector('.pill-item[data-panel=player]').focus()");await tick();
  check('没有鼠标悬停时，选中或键盘焦点不会展开名称',await js("(()=>{const b=document.querySelector('.pill-item[data-panel=player]');return b.getBoundingClientRect().width===38&&getComputedStyle(b.querySelector('.pill-label')).opacity==='0'})()"));
  const center=await js("(()=>{const r=document.querySelector('.pill-item[data-panel=player]').getBoundingClientRect();return {x:Math.round(r.left+r.width/2),y:Math.round(r.top+r.height/2)}})()");
  mainWindow.webContents.sendInputEvent({type:'mouseMove',...center});
  await until(()=>js("(()=>{const c=document.getElementById('burst-canvas');return !c.hidden&&Array.from(c.getContext('2d').getImageData(0,0,c.width,c.height).data).some((v,i)=>i%4===3&&v>0)})()"));
  check('真实鼠标进入圆环后Canvas绘制同色星尘与冲击波',await js("document.querySelector('.pill-item[data-panel=player]').classList.contains('burst-hit')&&getComputedStyle(document.getElementById('burst-canvas')).pointerEvents==='none'"));
  fs.writeFileSync(path.join(path.dirname(out),'widget-entry-burst.png'),(await mainWindow.webContents.capturePage()).toPNG());
  // Repeat the same real hover point while its label animation settles; the native surface must remain fixed.
  await until(async()=>{const point=await js("(()=>{const r=document.querySelector('.pill-item[data-panel=player]').getBoundingClientRect();return {x:Math.round(r.left+19),y:Math.round(r.top+19)}})()");mainWindow.webContents.sendInputEvent({type:'mouseMove',...point});return js("document.querySelector('.pill-item[data-panel=player]').getBoundingClientRect().width>110&&getComputedStyle(document.querySelector('.pill-item[data-panel=player] .pill-label')).opacity==='1'")});
  // Suppress navigation only in this test; leave native text-selection defaults
  // intact so double-clicking the real button reproduces the blue text highlight.
  await js("window.__qaPillClick=e=>e.stopImmediatePropagation();document.getElementById('edge-pill').addEventListener('click',window.__qaPillClick,true);getSelection().removeAllRanges()");
  try{
   const point=await js("(()=>{const r=document.querySelector('.pill-item[data-panel=player] .pill-label').getBoundingClientRect();return{x:Math.round(r.left+r.width/2),y:Math.round(r.top+r.height/2)}})()");
   for(const clickCount of [1,2]){
    mainWindow.webContents.sendInputEvent({type:'mouseDown',button:'left',clickCount,...point});
    mainWindow.webContents.sendInputEvent({type:'mouseUp',button:'left',clickCount,...point});
   }
   await tick();
   mainWindow.webContents.sendInputEvent({type:'keyDown',keyCode:'A',modifiers:['control']});
   mainWindow.webContents.sendInputEvent({type:'keyUp',keyCode:'A',modifiers:['control']});
   await tick();
   const selection=await js("({selected:getSelection().toString(),label:getComputedStyle(document.querySelector('.pill-label')).userSelect,metric:getComputedStyle(document.querySelector('.pill-metric')).userSelect,button:getComputedStyle(document.querySelector('.pill-item')).userSelect})");
   fs.writeFileSync(path.join(path.dirname(out),'text-selection-state.json'),JSON.stringify(selection,null,2));
   fs.writeFileSync(path.join(path.dirname(out),'text-selection.png'),(await mainWindow.webContents.capturePage()).toPNG());
   check('双击或Ctrl+A不选中入口文字，标签和状态文字均不可选中',selection.selected===''&&selection.label==='none'&&selection.metric==='none'&&selection.button==='none');
  }finally{await js("document.getElementById('edge-pill').removeEventListener('click',window.__qaPillClick,true);delete window.__qaPillClick;getSelection().removeAllRanges()")}
  check('实际悬停才展开名称，且没有蓝色外描边',await js("(()=>{const b=document.querySelector('.pill-item[data-panel=player]'),s=getComputedStyle(b);return getComputedStyle(b.querySelector('.pill-label')).opacity==='1'&&s.outlineStyle==='none'&&s.borderColor!=='rgb(88, 166, 255)'})()"));
  check('爆炸使用预留透明绘制区且不改变胶囊屏幕位置',mainWindow.getBounds().width>=154&&widget.lastLayout.x+widget.lastLayout.railLeft===widget.anchor.x&&widget.lastLayout.y+widget.lastLayout.railTop===widget.anchor.y);
  await capture('widget-hover.png');
  mainWindow.webContents.sendInputEvent({type:'mouseMove',x:1,y:1});
  await until(async()=>widget.panel===null&&!widget.entryBurst&&await js("getComputedStyle(document.querySelector('.pill-item[data-panel=player] .pill-label')).opacity==='0'"));
  check('鼠标离开收回名称，透明绘制区不遮挡桌面',widget.panel===null&&widget.ignoring);
  await until(async()=>widget.ignoring===true);
  check('胶囊外透明区域开启鼠标穿透',widget.ignoring);
  const currentCenter=await js("(()=>{const r=document.querySelector('.pill-item[data-panel=player] .ring-wrap').getBoundingClientRect();return {x:Math.round(r.left+r.width/2),y:Math.round(r.top+r.height/2)}})()");mainWindow.webContents.sendInputEvent({type:'mouseMove',...currentCenter});
  try{await until(async()=>widget.ignoring===false)}catch(error){
   fs.writeFileSync(path.join(path.dirname(out),'hover-input-failure.json'),JSON.stringify({native:widget.snapshot(),currentCenter,events:await js('window.__qaHoverInput'),dom:await js("({point:document.elementFromPoint("+currentCenter.x+","+currentCenter.y+")?.outerHTML,hover:[...document.querySelectorAll(':hover')].map(e=>e.id||e.className)})")},null,2));throw error;
  }
  await js("for(const t of ['mousemove','pointermove','mouseenter','mouseleave'])document.removeEventListener(t,window.__qaHoverListen,true)");
  check('鼠标进入可见胶囊恢复正常点击',!widget.ignoring);
  mainWindow.webContents.sendInputEvent({type:'mouseMove',x:1,y:1});await until(async()=>widget.panel===null&&!widget.entryBurst);
 },
 async docking(){
  const tick=()=>js("new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))");
  const settle=async predicate=>{for(let i=0;i<100;i++){if(await predicate())return;await new Promise(r=>setTimeout(r,20))}throw Error('Dock layout did not settle')};
  const saved={anchor:{...widget.anchor},edge:widget.edge};
  const audio=await js("({src:document.getElementById('music-audio').src,time:document.getElementById('music-audio').currentTime})");
  for(const edge of ['left','right','top','bottom']){
   await js("document.getElementById('card-close').click()");
   mainWindow.webContents.sendInputEvent({type:'mouseMove',x:1,y:1});await tick();
   // Await particle completion before checking the next docking direction.
   await settle(()=>!widget.entryBurst);
   widget.hover=false;widget.layout();
   const area=widget.area(),horizontal=widget.edge==='top'||widget.edge==='bottom',rw=horizontal?352:76,rh=horizontal?76:352;
   // Keep native cursor events outside the test window unless explicitly injected.
   const pointer=widget.screen.getCursorScreenPoint();
   const target={x:pointer.x<area.x+area.width/2?area.x+area.width-rw-100:area.x+100,y:pointer.y<area.y+area.height/2?area.y+area.height-rh-100:area.y+100};
   if(edge==='left')target.x=area.x+9;if(edge==='right')target.x=area.x+area.width-rw-9;
   if(edge==='top')target.y=area.y+9;if(edge==='bottom')target.y=area.y+area.height-rh-9;
   const bounds=mainWindow.getBounds(),moved={...bounds,x:Math.round(bounds.x+target.x-widget.anchor.x),y:Math.round(bounds.y+target.y-widget.anchor.y)};
   mainWindow.emit('will-move',{},moved);mainWindow.setBounds(moved);widget.onMove();mainWindow.emit('moved');
   await settle(()=>js("document.body.dataset.edge==='"+edge+"'"));
   const compact=mainWindow.getBounds(),direction={left:'right',right:'left',top:'down',bottom:'up'}[edge];
   check(edge+'边拖动松手后吸附并使用正确方向',widget.edge===edge&&widget.lastLayout.side===direction&&await js("(()=>{const r=document.getElementById('edge-pill').getBoundingClientRect();return document.body.dataset.orientation==='horizontal'?r.height===54:r.width===54})()"));
   await js("document.querySelector('.pill-item[data-panel=player]').focus()");await tick();
   check(edge+'边无真实悬停时名称保持收起',await js("getComputedStyle(document.querySelector('.pill-item[data-panel=player] .pill-label')).opacity==='0'"));
   const center=await js("(()=>{const r=document.querySelector('.pill-item[data-panel=player]').getBoundingClientRect();return {x:Math.round(r.left+19),y:Math.round(r.top+19)}})()");
   mainWindow.webContents.sendInputEvent({type:'mouseMove',...center});
   await settle(()=>js("!document.getElementById('burst-canvas').hidden"));
   check(edge+'边首次触碰入口仍显示爆炸绘制层',widget.entryBurst===true&&await js("getComputedStyle(document.getElementById('burst-canvas')).pointerEvents==='none'"));
   await settle(async()=>{const point=await js("(()=>{const r=document.querySelector('.pill-item[data-panel=player]').getBoundingClientRect();return {x:Math.round(r.left+19),y:Math.round(r.top+19)}})()");mainWindow.webContents.sendInputEvent({type:'mouseMove',...point});return js("getComputedStyle(document.querySelector('.pill-item[data-panel=player] .pill-label')).opacity==='1'")});
   await new Promise(r=>setTimeout(r,360));
   const hoverState=await js("(()=>{const b=document.querySelector('.pill-item[data-panel=player]'),r=b.getBoundingClientRect(),l=b.querySelector('.pill-label').getBoundingClientRect(),s=getComputedStyle(b);return {box:r.toJSON(),label:l.toJSON(),viewport:[innerWidth,innerHeight],outline:s.outlineStyle,border:s.borderColor,ok:r.left>=0&&r.top>=0&&r.right<=innerWidth&&r.bottom<=innerHeight&&l.left>=0&&l.right<=innerWidth&&l.top>=0&&l.bottom<=innerHeight&&s.outlineStyle==='none'&&s.borderColor!=='rgb(88, 166, 255)'}})()");
   fs.writeFileSync(path.join(path.dirname(out),'hover-'+edge+'.json'),JSON.stringify(hoverState,null,2));
   await capture('widget-edge-'+edge+'-hover.png');
   check(edge+'边悬停名称朝内完整展开且无蓝色描边',hoverState.ok);

   await js("document.querySelector('.pill-item[data-panel=player]').click()");await tick();await this.parkPanel();
   await settle(()=>js("document.getElementById('popout-card').getBoundingClientRect().width>200"));
   await new Promise(r=>setTimeout(r,250));
   check(edge+'边功能卡片完整位于屏幕内且不压住胶囊',await js("(()=>{const r=document.getElementById('popout-card').getBoundingClientRect(),p=document.getElementById('edge-pill').getBoundingClientRect();return r.left>=0&&r.top>=0&&r.right<=innerWidth&&r.bottom<=innerHeight&&(r.right<=p.left||r.left>=p.right||r.bottom<=p.top||r.top>=p.bottom)})()"));
   for(const name of ['volume','chat','visual','queue','settings','player']){
    await js("if(document.body.dataset.panel!=='"+name+"')document.querySelector('.pill-item[data-panel="+name+"]').click()");await tick();await this.parkPanel();
    check(edge+'边'+name+'浮卡可切换且无横向溢出',await js("document.body.dataset.panel==='"+name+"'&&document.getElementById('popout-card').scrollWidth<=document.getElementById('popout-card').clientWidth"));
   }
   await capture('widget-edge-'+edge+'.png');
  }
  check('四边吸附切换不重载或暂停当前音乐',await js("document.getElementById('music-audio').src==="+JSON.stringify(audio.src)+"&&!document.getElementById('music-audio').paused"));
  await js("document.getElementById('card-close').click()");mainWindow.webContents.sendInputEvent({type:'mouseMove',x:1,y:1});
  widget.anchor=saved.anchor;widget.edge=saved.edge;widget.hover=false;widget.layout();widget.save();await tick();
  check('吸附位置只保存到独立窗口状态文件',JSON.parse(fs.readFileSync(widget.stateFile,'utf8')).edge===saved.edge);
  await js("document.querySelector('.pill-item[data-panel=player]').click()");await tick();
 },
 async controls(){
  const tick=()=>js("new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))");
  await this.docking();
  check('唯一 Edge HUD 入口，未加载旧浅色页面或样式',await js("document.documentElement.dataset.ui==='edge-hud'&&!Array.from(document.styleSheets).some(s=>/\\/(styles|settings)\\.css/.test(s.href||''))&&document.querySelectorAll('.pill-item').length===6"));
  check('参考稿暗色磨砂浮卡与六色圆环生效',await js("getComputedStyle(document.getElementById('popout-card')).backgroundColor==='rgba(12, 13, 18, 0.9)'&&getComputedStyle(document.documentElement).colorScheme==='dark'&&document.querySelectorAll('.ring-svg').length===6"));
  check('播放面板是32频段真实频谱，不是模拟播放',await js("document.querySelectorAll('.spec-bar').length===32&&document.getElementById('spec-wrap').dataset.active==='true'&&Array.from(document.querySelectorAll('.spec-bar')).some(b=>Number(b.dataset.level)>0)"));
  await js("document.querySelector('.pill-item[data-panel=chat]').click();document.getElementById('chat-input').focus()");
  await js("new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))");
  await js("(()=>{const box=document.getElementById('chat-input');window.__qaInputBefore=box.value;box.value='选中并编辑';box.focus();box.setSelectionRange(2,2)})()");
  mainWindow.webContents.sendInputEvent({type:'keyDown',keyCode:'A',modifiers:['control']});
  mainWindow.webContents.sendInputEvent({type:'keyUp',keyCode:'A',modifiers:['control']});
  await tick();
  check('输入框Ctrl+A仍正常全选，不受界面禁选影响',await js("(()=>{const box=document.getElementById('chat-input');return box.selectionStart===0&&box.selectionEnd===box.value.length})()"));
  await js("document.getElementById('chat-input').value=window.__qaInputBefore;delete window.__qaInputBefore");
  const chatSelection=await js("(()=>{const message=document.createElement('div');message.className='message';const content=document.createElement('div');content.className='message-content';content.textContent='聊天正文可以复制';message.append(content);document.querySelector('.chat-log').append(message);const range=document.createRange();range.selectNodeContents(content);const selection=getSelection();selection.removeAllRanges();selection.addRange(range);const result={text:selection.toString(),style:getComputedStyle(content).userSelect};selection.removeAllRanges();message.remove();return result})()");
  check('聊天正文仍可选中复制，禁选只作用于界面标签',chatSelection.text==='聊天正文可以复制'&&chatSelection.style==='text');
  check('聊天输入框仍可正常选择文字',await js("getComputedStyle(document.getElementById('chat-input')).userSelect==='text'"));
  check('对话浮卡可直接输入，键盘焦点明确可见',await js("document.activeElement.id==='chat-input'&&getComputedStyle(document.getElementById('chat-input')).borderColor==='rgb(88, 166, 255)'"));
  await js("document.querySelector('.pill-item[data-panel=player]').click()");
 },
 async interactions(){
  const tick=()=>js("new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))");
  const before=await js("({src:document.getElementById('music-audio').src,time:document.getElementById('music-audio').currentTime})");
  for(const name of ['volume','chat','visual','queue','settings','player']){
   await js("document.querySelector('.pill-item[data-panel="+name+"]').click()");await tick();
   check('HUD导航可切换 '+name+' 且只显示一张浮卡',await js("document.body.dataset.panel==='"+name+"'&&document.querySelectorAll('.card-panel:not([hidden])').length===1"));
  }
  check('六张浮卡切换不重新加载或暂停真实音频',await js("document.getElementById('music-audio').src==="+JSON.stringify(before.src)+"&&!document.getElementById('music-audio').paused&&document.getElementById('music-audio').currentTime>="+before.time));
  await js("document.querySelector('.pill-item[data-panel=visual]').click()");await tick();
  const compactBounds=mainWindow.getBounds(),anchorBefore={...widget.anchor};
  const display=widget.screen.getDisplayMatching(compactBounds);
  let entered=false,left=false;mainWindow.once('enter-full-screen',()=>{entered=true});mainWindow.once('leave-full-screen',()=>{left=true});
  await js("document.getElementById('visual-immersive').click()");
  for(let i=0;i<60&&!entered;i++)await new Promise(r=>setTimeout(r,30));
  await new Promise(r=>setTimeout(r,250));await tick();
  const full=mainWindow.getBounds();
  check('沉浸模式进入所在显示器原生全屏，覆盖任务栏而非手机窄屏',entered&&widget.immersive&&['x','y','width','height'].every(key=>Math.abs(full[key]-display.bounds[key])<=1));
  check('沉浸模式隐藏独立歌词且不更改胶囊位置',!widget.lyricsWindow.isVisible()&&widget.anchor.x===anchorBefore.x&&widget.anchor.y===anchorBefore.y);

  check('沉浸模式铺满窗口而非局限在浮卡内',await js("(()=>{const r=document.querySelector('.visual-box').getBoundingClientRect();return document.body.classList.contains('immersive')&&Math.abs(r.left)<1&&Math.abs(r.top)<1&&Math.abs(r.width-innerWidth)<1&&Math.abs(r.height-innerHeight)<1&&document.querySelector('.immersive-exit').checkVisibility({visibilityProperty:true})})()"));
  await capture('edge-immersive.png');
  mainWindow.webContents.sendInputEvent({type:'keyDown',keyCode:'Escape'});mainWindow.webContents.sendInputEvent({type:'keyUp',keyCode:'Escape'});for(let i=0;i<60&&!left;i++)await new Promise(r=>setTimeout(r,30));await new Promise(r=>setTimeout(r,100));await tick();
  check('Esc退出沉浸并恢复氛围浮卡',await js("!document.body.classList.contains('immersive')&&document.body.dataset.panel==='visual'&&!document.getElementById('music-audio').paused"));
  check('退出全屏恢复原生浮卡尺寸与吸附位置',left&&!widget.immersive&&['x','y','width','height'].every(key=>Math.abs(mainWindow.getBounds()[key]-compactBounds[key])<=1)&&widget.anchor.x===anchorBefore.x&&widget.anchor.y===anchorBefore.y);
  const lyricsWindow=widget.lyricsWindow;
  const visibilityWrites=[],forwardLyrics=widget.updateLyrics;
  widget.updateLyrics=function(data){if(typeof data?.visible==='boolean')visibilityWrites.push(data.visible);return forwardLyrics.call(this,data)};
  await lyricsWindow.webContents.executeJavaScript("document.getElementById('lyrics-close').click()",true);await new Promise(r=>setTimeout(r,350));
  check('歌词关闭按钮隐藏独立歌词、保存状态且不暂停音乐',!lyricsWindow.isVisible()&&JSON.parse(fs.readFileSync(widget.stateFile)).lyrics.visible===false&&await js("!document.getElementById('music-audio').paused&&!document.getElementById('dock-enabled').checked"));
  widget.updateLyrics({levels:[.5,.5,.5]});widget.hide();widget.show();
  await js("dispatchEvent(new Event('resize'))");await new Promise(r=>setTimeout(r,100));
  check('更新频谱或重开插件不会强行显示已关闭歌词',!lyricsWindow.isVisible());
  check('歌词通知与窗口刷新不反向回写开关，避免关闭状态循环竞争',visibilityWrites.length===0);
  await js("document.querySelector('.pill-item[data-panel=settings]').click();document.getElementById('dock-enabled').checked=true;document.getElementById('dock-enabled').dispatchEvent(new Event('change',{bubbles:true}))");await new Promise(r=>setTimeout(r,100));
  check('设置可以重新开启桌面歌词',lyricsWindow.isVisible()&&visibilityWrites.length===1&&visibilityWrites[0]===true);
  widget.updateLyrics=forwardLyrics;
  await js("document.querySelector('.pill-item[data-panel=chat]').click();window.__scrollProbe=document.createElement('div');window.__scrollProbe.style.minHeight='2000px';document.getElementById('chat-log').append(window.__scrollProbe);document.getElementById('chat-log').scrollTop=80");
  check('移除滚动滑块但保留聊天和设置滚动能力',await js("getComputedStyle(document.getElementById('chat-log')).scrollbarWidth==='none'&&getComputedStyle(document.querySelector('.settings-scroll')).scrollbarWidth==='none'&&document.getElementById('chat-log').scrollTop>0&&getComputedStyle(document.getElementById('chat-log'),'::-webkit-scrollbar').display==='none'"));
  await js("window.__scrollProbe.remove();delete window.__scrollProbe;document.querySelector('.pill-item[data-panel=visual]').click()");

  const old=lyricsWindow.getBounds();lyricsWindow.setPosition(old.x+15,old.y-15);await new Promise(r=>setTimeout(r,350));
  const lyricWindowState={topmost:lyricsWindow.isAlwaysOnTop(),alpha:(await lyricsWindow.webContents.capturePage()).toBitmap()[3],old,bounds:lyricsWindow.getBounds(),saved:widget.dockPosition};fs.writeFileSync(path.join(path.dirname(out),'lyric-window-state.json'),JSON.stringify(lyricWindowState,null,2));
  check('歌词使用独立透明置顶窗口，拖动位置可保存',lyricWindowState.topmost&&lyricWindowState.alpha===0&&lyricWindowState.saved?.x===old.x+15);
  await js("document.querySelector('.pill-item[data-panel=settings]').click();document.getElementById('dock-reset').click()");await tick();
  check('歌词条一键恢复独立窗口默认位置',widget.dockPosition===null);
  await js("document.querySelector('.pill-item[data-panel=player]').click()");await tick();await this.parkPanel();
 },
 async lyricAppearance(){
  const lyrics=code=>widget.lyricsWindow.webContents.executeJavaScript(code,true);
  const until=async predicate=>{for(let i=0;i<80;i++){if(await predicate())return;await new Promise(r=>setTimeout(r,25))}throw Error('Lyric appearance did not sync')};
  const source=await js("document.getElementById('music-audio').src");
  await js("document.getElementById('settings-lyric-style').open=true;document.getElementById('settings-lyric-style').scrollIntoView({block:'start'})");
  check('歌词设置包含六组配色与自定义入口',await js("document.querySelectorAll('[data-lyric-preset]').length===6&&document.getElementById('lyric-color-mode').options.length===2"));
  await js("document.querySelector('[data-lyric-preset=aurora]').click()");
  await until(()=>lyrics("document.getElementById('desktop-lyric-current').dataset.lyricMode==='gradient'"));
  await js("(()=>{for(const [id,value] of [['lyric-gradient-start','#72efdd'],['lyric-gradient-end','#c77dff'],['lyric-gradient-angle','135'],['lyric-stroke-color','#102030'],['lyric-stroke-width','0.75'],['lyric-font-size','20']]){const e=document.getElementById(id);e.value=value;e.dispatchEvent(new Event('input',{bubbles:true}))}document.getElementById('lyric-shadow').checked=false;document.getElementById('lyric-shadow').dispatchEvent(new Event('input',{bubbles:true}))})()");
  await until(()=>lyrics("getComputedStyle(document.getElementById('desktop-lyric-current'),'::before').webkitTextStrokeWidth==='1.5px'"));
  const appearanceQuery="(()=>{const e=document.getElementById('desktop-lyric-current'),s=getComputedStyle(e),fill=getComputedStyle(e.querySelector('.lyric-fill')),outline=getComputedStyle(e,'::before');return fill.backgroundImage.includes('135deg')&&fill.backgroundImage.includes('114, 239, 221')&&fill.backgroundImage.includes('199, 125, 255')&&outline.webkitTextStrokeColor==='rgb(16, 32, 48)'&&fill.webkitTextFillColor==='rgba(0, 0, 0, 0)'&&s.fontSize==='20px'&&s.filter==='none'})()";
  // Every input emits a separate IPC snapshot. The outline can arrive before
  // the font/shadow snapshot; assert the complete state, not that partial frame.
  await until(()=>lyrics(appearanceQuery));
  check('自定义渐变方向、描边颜色粗细、字号实时同步独立歌词窗',await lyrics(appearanceQuery));
  await lyrics("new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))");await new Promise(r=>setTimeout(r,150));
  fs.writeFileSync(path.join(path.dirname(out),'lyrics-gradient-state.json'),JSON.stringify(await lyrics("({text:document.getElementById('desktop-lyric-current').textContent,style:document.getElementById('desktop-lyric-current').getAttribute('style'),fill:getComputedStyle(document.querySelector('#desktop-lyric-current > .lyric-fill')).backgroundImage})"),null,2));
  fs.writeFileSync(path.join(path.dirname(out),'lyrics-gradient.png'),(await widget.lyricsWindow.webContents.capturePage()).toPNG());
  await capture('lyrics-style-settings.png');
  await js("document.getElementById('lyric-color-mode').value='solid';document.getElementById('lyric-color-mode').dispatchEvent(new Event('input',{bubbles:true}));document.getElementById('lyric-solid-color').value='#ff713c';document.getElementById('lyric-solid-color').dispatchEvent(new Event('input',{bubbles:true}))");
  await until(()=>lyrics("getComputedStyle(document.querySelector('#desktop-lyric-current > .lyric-fill')).webkitTextFillColor==='rgb(255, 113, 60)'"));
  check('自定义纯色切换清除渐变背景',await lyrics("getComputedStyle(document.querySelector('#desktop-lyric-current > .lyric-fill')).backgroundImage==='none'"));
  await js("document.getElementById('lyric-style-reset').click()");
  await until(()=>lyrics("getComputedStyle(document.getElementById('desktop-lyric-current')).fontSize==='14px'"));
  check('恢复默认只重置歌词外观',await js("JSON.parse(localStorage.getItem('claudio:edge-hud')).lyricStyle.color==='#ffffff'&&document.getElementById('music-audio').src==="+JSON.stringify(source)+"&&!document.getElementById('music-audio').paused"));
  await js("document.querySelector('[data-lyric-preset=aurora]').click()");
  await until(()=>lyrics("document.getElementById('desktop-lyric-current').dataset.lyricMode==='gradient'"));
  const previousText={current:widget.lyrics.current,next:widget.lyrics.next};
  const beforeSize=widget.lyricsWindow.getBounds();
  await lyrics("window.__resizeInputs=[];for(const name of ['pointerdown','pointermove','pointerup'])document.getElementById('lyrics-resize').addEventListener(name,e=>window.__resizeInputs.push({type:e.type,screenX:e.screenX,screenY:e.screenY,clientX:e.clientX,clientY:e.clientY,pointerId:e.pointerId}))");
  const resizePoint=await lyrics("(()=>{const r=document.getElementById('lyrics-resize').getBoundingClientRect();return {x:Math.round(r.left+r.width/2),y:Math.round(r.top+r.height/2)}})()");
  // sendInputEvent does not move the OS cursor. Substitute only the native
  // cursor reader in this isolated test; production always reads Electron screen.
  const nativeScreen=widget.screen;let pointer={x:beforeSize.x+resizePoint.x,y:beforeSize.y+resizePoint.y};
  widget.screen=new Proxy(nativeScreen,{get(target,key){return key==='getCursorScreenPoint'?()=>({...pointer}):Reflect.get(target,key)}});
  try{
   widget.lyricsWindow.webContents.sendInputEvent({type:'mouseDown',button:'left',clickCount:1,...resizePoint});
   await until(async()=>widget.lyricGesture?.kind==='resize');
   pointer.x+=120;pointer.y+=25;
   widget.lyricsWindow.webContents.sendInputEvent({type:'mouseMove',x:resizePoint.x+120,y:resizePoint.y+25});
   await until(async()=>widget.dockSize.width>=beforeSize.width+100);
   widget.lyricsWindow.webContents.sendInputEvent({type:'mouseUp',button:'left',clickCount:1,x:resizePoint.x+120,y:resizePoint.y+25});
   await until(async()=>!widget.lyricGesture);
   check('右下角拖动实际改变独立歌词窗大小',widget.dockSize.width>=beforeSize.width+100&&widget.dockSize.height>=beforeSize.height+20);
   const beforeMove=widget.lyricsWindow.getBounds();pointer={x:beforeMove.x+80,y:beforeMove.y+20};
   widget.lyricsWindow.webContents.sendInputEvent({type:'mouseDown',button:'left',clickCount:1,x:80,y:20});
   await until(async()=>widget.lyricGesture?.kind==='move');pointer.x+=30;pointer.y-=15;
   widget.lyricsWindow.webContents.sendInputEvent({type:'mouseMove',x:110,y:5});
   await until(async()=>widget.lyricsWindow.getBounds().x===beforeMove.x+30);
   widget.lyricsWindow.webContents.sendInputEvent({type:'mouseUp',button:'left',clickCount:1,x:110,y:5});
   await until(async()=>!widget.lyricGesture);
   check('歌词空白可拖动且移动不会被当作缩放',widget.lyricsWindow.getBounds().y===beforeMove.y-15&&widget.lyricsWindow.getBounds().width===beforeMove.width);
  }finally{widget.screen=nativeScreen;if(widget.lyricGesture)widget.endLyricsGesture({cancel:true})}
  await new Promise(r=>setTimeout(r,350));
  check('手动歌词大小保存在原窗口状态文件',JSON.parse(fs.readFileSync(widget.stateFile,'utf8')).lyrics.width===widget.dockSize.width);
  const line='第一字完整显示，长句歌词自动延长，不会截断末尾。'.repeat(9);
  // Hold the synthetic long line stable: the live LRC clock otherwise replaces it mid-assertion.
  const liveUpdateLyrics=widget.updateLyrics;
  widget.updateLyrics=function(data){if(typeof data?.current==='string'||typeof data?.next==='string')return;return liveUpdateLyrics.call(this,data)};
  try {
  liveUpdateLyrics.call(widget,{current:line,next:'完整长句显示验证'});
  await until(async()=>widget.lyricsWindow.getBounds().width>beforeSize.width+150);
  await new Promise(r=>setTimeout(r,200));
  const fit=widget.lyricsWindow.getBounds(),area=widget.lyricsArea();
  check('长句自动扩展歌词窗且不超出屏幕工作区',fit.width<=area.width-16&&fit.x>=area.x&&fit.x+fit.width<=area.x+area.width);
  fs.writeFileSync(path.join(path.dirname(out),'lyrics-long-state.json'),JSON.stringify(await lyrics("(()=>{const e=document.getElementById('desktop-lyric-current'),f=e.querySelector('.lyric-fill'),r=f.getBoundingClientRect(),p=document.querySelector('.lyric-lines').getBoundingClientRect();return {text:e.textContent,whiteSpace:getComputedStyle(e).whiteSpace,textOverflow:getComputedStyle(e).textOverflow,inset:r.left-p.left,scrollWidth:f.scrollWidth,clientWidth:f.clientWidth,window:[innerWidth,innerHeight]}})()"),null,2));
  check('超长歌词完整换行、首字留白且不使用省略号',await lyrics("(()=>{const e=document.getElementById('desktop-lyric-current'),f=e.querySelector('.lyric-fill'),r=f.getBoundingClientRect(),p=document.querySelector('.lyric-lines').getBoundingClientRect();return e.textContent.length>100&&getComputedStyle(e).whiteSpace==='normal'&&getComputedStyle(e).textOverflow==='clip'&&r.left-p.left>=4&&f.scrollWidth<=f.clientWidth+1})()"));
  fs.writeFileSync(path.join(path.dirname(out),'lyrics-long-line.png'),(await widget.lyricsWindow.webContents.capturePage()).toPNG());
  } finally { widget.updateLyrics=liveUpdateLyrics; }
  await lyrics("window.claudioLyrics.action('reset-size')");widget.updateLyrics(previousText);
  await until(async()=>widget.dockSize.width===470&&widget.dockSize.height===76);
  await js("document.getElementById('settings-lyric-style').open=false;document.querySelector('#panel-settings .settings-scroll').scrollTop=0");
 },
 async settings(){
  await this.lyricAppearance();
  check('设置复用同一HUD字体和控件语言',await js("getComputedStyle(document.getElementById('panel-settings')).fontFamily===getComputedStyle(document.body).fontFamily"));
  await js("document.getElementById('cfg-ds-key').setAttribute('aria-invalid','true');document.getElementById('cfg-ds-key').focus()");
  check('错误字段聚焦后仍保留明显错误边框',await js("getComputedStyle(document.getElementById('cfg-ds-key')).borderColor==='rgb(255, 139, 153)'"));
  await js("document.getElementById('cfg-ds-key').removeAttribute('aria-invalid');document.getElementById('cfg-ds-key').blur()");
 },
 async layout(label){
  const result=await js("(()=>{const c=document.getElementById('popout-card').getBoundingClientRect(),r=document.getElementById('edge-pill').getBoundingClientRect(),d=document.getElementById('desk-lyric').getBoundingClientRect();return {width:innerWidth,height:innerHeight,card:c.toJSON(),rail:r.toJSON(),dock:d.toJSON(),ok:c.width>200&&c.height>0&&c.left>=0&&c.right<=innerWidth&&c.top>=8&&c.bottom<=innerHeight-8&&(c.right<=r.left||c.left>=r.right||c.bottom<=r.top||c.top>=r.bottom)}})()");
  const expected=/^(\d+)×(\d+)$/.exec(label);
  fs.writeFileSync(path.join(path.dirname(out),'hud-layout-'+label+'.json'),JSON.stringify(result,null,2));
  check(label+' 悬浮卡在透明宿主内，歌词使用独立窗口',result.ok&&(!expected||(result.width===Number(expected[1])&&result.height===Number(expected[2]))));
 }
});








exports.runSmoke=async function(context){
 const checks=[],out=process.env.CLAUDIO_DESKTOP_REPORT,ignores=[];
 const previousIgnore=context.widget.ignore.bind(context.widget);context.widget.ignore=value=>{ignores.push({t:Date.now(),value,panel:context.widget.panel,hover:context.widget.hover});previousIgnore(value)};
 const js=code=>context.mainWindow.webContents.executeJavaScript(code,true);
 const check=(name,ok)=>{if(!ok)throw Error(name);checks.push(name)};
 const capture=async name=>fs.writeFileSync(path.join(path.dirname(out),name),(await context.mainWindow.webContents.capturePage()).toPNG());
 try{const suite=exports.createChecks({...context,js,check,out,capture});for(let n=0;n<4;n++)await suite.capsule();fs.writeFileSync(out,JSON.stringify({ok:true,checks},null,2))}
 catch(error){fs.writeFileSync(path.join(path.dirname(out),'hover-input-failure.json'),JSON.stringify({ignores,native:context.widget.snapshot(),events:await js('window.__qaHoverInput')},null,2));fs.writeFileSync(out,JSON.stringify({ok:false,error:String(error.stack||error),checks},null,2));throw error}
 finally{context.widget.ignore=previousIgnore}
};
