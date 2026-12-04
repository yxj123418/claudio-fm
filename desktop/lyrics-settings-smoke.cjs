const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
exports.runSmoke=async function({widget,mainWindow,app}){
 const out=process.env.CLAUDIO_DESKTOP_REPORT,checks=[],dir=path.dirname(out);
 const main=code=>mainWindow.webContents.executeJavaScript(code,true),bar=code=>widget.lyricsWindow.webContents.executeJavaScript(code,true);
 const editor=code=>widget.lyricsSettingsWindow.webContents.executeJavaScript(code,true);
 const check=(label,ok)=>{checks.push({label,ok:!!ok});assert.ok(ok,label);console.log('PASS '+label)};
 const until=async(predicate,label)=>{for(let n=0;n<(process.env.CLAUDIO_QA_LYRICS_MANUAL?4000:150);n++){if(await predicate())return;await delay(30)}throw Error('等待超时: '+label)};
 const input=async(id,value,event='input')=>editor('(()=>{const e=document.getElementById('+JSON.stringify(id)+');e['+JSON.stringify(typeof value==='boolean'?'checked':'value')+']='+JSON.stringify(value)+';e.dispatchEvent(new Event('+JSON.stringify(event)+',{bubbles:true}))})()');
 const click=async(window,selector)=>{
  const p=await window.webContents.executeJavaScript('(()=>{const e=document.querySelector('+JSON.stringify(selector)+');e.scrollIntoView({block:"nearest"});const r=e.getBoundingClientRect();return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}})()');
  window.webContents.sendInputEvent({type:'mouseMove',...p});window.webContents.sendInputEvent({type:'mouseDown',button:'left',clickCount:1,...p});window.webContents.sendInputEvent({type:'mouseUp',button:'left',clickCount:1,...p});await delay(80);
 };
 const open=async()=>{await click(widget.lyricsWindow,'#lyrics-settings');await until(async()=>widget.lyricsSettingsWindow&&!widget.lyricsSettingsWindow.isDestroyed()&&!widget.lyricsSettingsWindow.webContents.isLoading()&&await editor("document.querySelectorAll('[data-lyric-preset]').length===6"),'歌词模块设置打开');};
 try{
  if(process.env.CLAUDIO_EXPECTED_ASAR_SHA256){const sha=require('node:crypto').createHash('sha256').update(require('original-fs').readFileSync(app.getAppPath())).digest('hex');check('实际便携EXE归档与审计哈希一致',sha===process.env.CLAUDIO_EXPECTED_ASAR_SHA256)}
  widget.setLyricsVisible(true);await main("document.getElementById('music-audio').muted=true");
  // Exercise the real audio element and decoder with an isolated local WAV, never online music.
  const wav=Buffer.from(fs.readFileSync(path.join(process.env.CLAUDIO_DESKTOP_DATA,'radio','music','low.wav')).subarray(0,44+22050*2*2));wav.writeUInt32LE(wav.length-8,4);wav.writeUInt32LE(wav.length-44,40);
  await main("(async()=>{const bytes=Uint8Array.from(atob("+JSON.stringify(wav.toString('base64'))+"),c=>c.charCodeAt(0));const a=document.getElementById('music-audio');a.muted=true;a.src=URL.createObjectURL(new Blob([bytes],{type:'audio/wav'}));a.loop=true;await a.play()})()");

  await until(()=>main("!document.getElementById('music-audio').paused&&document.getElementById('music-audio').currentTime>0"),'先开始真实静音测试音轨');
  const panel=widget.panel,size={...widget.dockSize},audio=await main("(()=>{const a=document.getElementById('music-audio');return {src:a.src,paused:a.paused}})()");
  check('桌面歌词模块本身有自定义设置入口',await bar("Boolean(document.getElementById('lyrics-settings'))"));
  check('歌词条不能越权直接写入设置IPC',await bar("window.claudioLyrics.configure({style:{fontSize:24}})")===null);
  await open();
  if(process.env.CLAUDIO_QA_LYRICS_MANUAL==='1'){console.log('NATIVE_READY='+dir);await until(()=>fs.existsSync(path.join(dir,'native-inspection-done')),'原生取色器人工/代理复核');}
  check('真实鼠标点击歌词设置，不切换主模块',widget.panel===panel);
  check('设置独立获取输入焦点，歌词条仍不抢聊天焦点',widget.lyricsSettingsWindow.isFocusable()&&!widget.lyricsWindow.isFocusable()&&widget.lyricsSettingsWindow.getParentWindow()===widget.lyricsWindow);
  check('打开设置不改变歌词手动大小或字号缩放参考',JSON.stringify(size)===JSON.stringify(widget.dockSize));
  const b=widget.lyricsSettingsWindow.getBounds(),area=widget.lyricsArea();check('设置弹层完整位于当前显示器工作区',b.x>=area.x&&b.y>=area.y&&b.x+b.width<=area.x+area.width&&b.y+b.height<=area.y+area.height);
  const first=widget.lyricsSettingsWindow;await open();check('重复点击复用同一设置窗口',first===widget.lyricsSettingsWindow);
  await input('lyric-color-mode','solid');await input('lyric-solid-color','#123abc');await input('lyric-font-size',20);await input('lyric-stroke-width',.75);await input('lyric-shadow',false);await input('lyric-auto-width',false);
  await until(()=>widget.lyrics.style.color==='#123abc'&&widget.lyrics.style.fontSize===20&&widget.lyrics.style.strokeWidth===.75&&!widget.lyrics.style.shadow&&!widget.lyrics.style.autoWidth,'纯色和自定义输入应用');
  await until(()=>main("document.getElementById('lyric-solid-color').value==='#123abc'&&JSON.parse(localStorage.getItem('claudio:edge-hud')).lyricStyle.fontSize===20"),'主设置同步并持久保存');
  check('颜色、字号、描边、阴影、自适应均在模块内即时生效并保存',true);
  await until(()=>bar("getComputedStyle(document.getElementById('desktop-lyric-current')).fontSize==='20px'"),'实际歌词字体变化');
  check('实际歌词文字渲染使用自定义字号和颜色',await bar("document.getElementById('desktop-lyric-current').style.getPropertyValue('--lyric-color')==='#123abc'"));
  await click(widget.lyricsSettingsWindow,'[data-lyric-preset=gold]');await until(()=>widget.lyrics.style.mode==='gradient'&&widget.lyrics.style.gradientStart==='#fff4bf','配色预设');
  await input('lyric-gradient-start','#112233');await input('lyric-gradient-end','#ddeeff');await input('lyric-gradient-angle',135);
  await until(()=>widget.lyrics.style.gradientStart==='#112233'&&widget.lyrics.style.gradientEnd==='#ddeeff'&&widget.lyrics.style.angle===135,'自定义渐变');
  check('预设、双色渐变和角度可执行，不只是静态预览',await bar("document.getElementById('desktop-lyric-current').dataset.lyricMode==='gradient'"));
  await input('lyric-settings-frameless','frameless','change');await input('lyric-settings-orientation','vertical','change');
  await until(()=>widget.lyrics.frameless&&widget.lyrics.orientation==='vertical','方向背景');
  check('模块内横竖排与背景设置同步主界面',await main("document.getElementById('dock-orientation').value==='vertical'&&document.getElementById('dock-style').textContent==='磨砂'"));
  await editor("(()=>{const e=document.getElementById('lyric-font-size');for(let n=12;n<=24;n++){e.value=n;e.dispatchEvent(new Event('input',{bubbles:true}))}})()");
  await until(()=>widget.lyrics.style.fontSize===24,'快速拖动字号');await delay(250);
  check('快速连续拖动设置最终值不被旧状态覆盖',widget.lyrics.style.fontSize===24&&await main("JSON.parse(localStorage.getItem('claudio:edge-hud')).lyricStyle.fontSize===24"));
  await main("(()=>{const e=document.getElementById('lyric-solid-color');e.value='#abcdef';e.dispatchEvent(new Event('input',{bubbles:true}))})()");
  await until(()=>editor("document.getElementById('lyric-solid-color').value==='#abcdef'"),'反向同步');check('总设置页反向修改能同步已经打开的歌词设置',true);
  await click(widget.lyricsSettingsWindow,'#lyric-style-reset');await until(()=>widget.lyrics.style.fontSize===14&&widget.lyrics.style.mode==='solid'&&widget.lyrics.style.color==='#ffffff','恢复默认');check('模块内恢复默认可执行',true);
  await input('lyric-settings-orientation','horizontal','change');await input('lyric-settings-frameless','framed','change');await click(widget.lyricsSettingsWindow,'[data-lyric-preset=mint]');
  await until(()=>widget.lyrics.style.mode==='gradient'&&widget.lyrics.style.gradientStart==='#5eead4'&&widget.lyrics.orientation==='horizontal','最终预览');
  widget.updateLyrics({current:'也许故事正在发生着',next:'让每一句歌词，都由你自定义'});
  await until(()=>editor("document.getElementById('lyric-gradient-start').value==='#5eead4'&&document.getElementById('lyric-settings-status').textContent.includes('已生效')&&document.getElementById('lyric-style-preview').textContent==='也许故事正在发生着'"),'最终设置预览刷新');await delay(300);
  await editor("document.querySelector('.settings-body').scrollTop=0");await delay(200);
  fs.writeFileSync(path.join(dir,'lyrics-settings-panel.png'),(await widget.lyricsSettingsWindow.webContents.capturePage()).toPNG());
  fs.writeFileSync(path.join(dir,'lyrics-settings-bar.png'),(await widget.lyricsWindow.webContents.capturePage()).toPNG());
  check('预览填色和描边字形同字号，不出现重叠文字',await editor("getComputedStyle(document.querySelector('#lyric-style-preview .lyric-fill')).fontSize===getComputedStyle(document.getElementById('lyric-style-preview')).fontSize"));
  check('设置内容可滚动且无横向裁剪',await editor("document.documentElement.scrollWidth===innerWidth&&document.querySelector('.settings-body').scrollWidth<=document.querySelector('.settings-body').clientWidth+1"));
  const beforeClose={...widget.dockSize};await click(widget.lyricsSettingsWindow,'#lyric-settings-done');await until(()=>!widget.lyricsSettingsWindow,'完成关闭');
  check('关闭设置不改变歌词尺寸或暂停正在播放的音乐',JSON.stringify(beforeClose)===JSON.stringify(widget.dockSize)&&await main('(()=>{const a=document.getElementById("music-audio");return a.src==='+JSON.stringify(audio.src)+'&&a.paused==='+audio.paused+'})()'));
  await open();check('重新打开保留自定义配色',await editor("document.getElementById('lyric-gradient-start').value==='#5eead4'"));
  const loaded=new Promise(resolve=>mainWindow.webContents.once('did-finish-load',resolve));mainWindow.webContents.reload();await loaded;
  await until(()=>main("document.getElementById('lyric-gradient-start').value==='#5eead4'"),'主窗口重载持久化');
  check('主窗口重载后仍从原有本机配置恢复设置',widget.lyrics.style.gradientStart==='#5eead4');
  await editor("document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))");await until(()=>!widget.lyricsSettingsWindow,'Esc关闭设置');check('Esc只关闭歌词设置',widget.lyrics.visible);
  await open();widget.setLyricsVisible(false);await until(()=>!widget.lyricsSettingsWindow,'隐藏时销毁设置');check('隐藏歌词同时关闭设置，不留下悬空窗口',true);
  widget.setLyricsVisible(true);check('重新显示歌词不会意外重开设置',!widget.lyricsSettingsWindow);
  fs.writeFileSync(out,JSON.stringify({ok:true,checks,screenshots:[path.join(dir,'lyrics-settings-panel.png'),path.join(dir,'lyrics-settings-bar.png')]},null,2));
 }catch(error){fs.writeFileSync(out,JSON.stringify({ok:false,error:String(error.stack||error),checks},null,2));throw error}
};
