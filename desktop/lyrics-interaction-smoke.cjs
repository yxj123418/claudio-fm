const fs=require('node:fs'),path=require('node:path'),{execFileSync}=require('node:child_process');
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
// Read the real Windows hit target. Renderer .click() alone misses native occlusion.
function nativeHits(points){
 const script=`Add-Type -TypeDefinition @"
using System; using System.Runtime.InteropServices;
public class LyricHitProbe {
 [StructLayout(LayoutKind.Sequential)] public struct Point {public int X; public int Y;}
 [DllImport("user32.dll")] public static extern IntPtr WindowFromPoint(Point p);
 [DllImport("user32.dll")] public static extern IntPtr GetAncestor(IntPtr h, uint f);
}
"@\n@(${points.map(p=>`[pscustomobject]@{ X=${p.x}; Y=${p.y} }`).join(';')}) | ForEach-Object { $p = New-Object LyricHitProbe+Point; $p.X=$_.X; $p.Y=$_.Y; [LyricHitProbe]::GetAncestor([LyricHitProbe]::WindowFromPoint($p),2).ToInt64().ToString() }`;
 return execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',script],{encoding:'utf8',windowsHide:true}).trim().split(/\r?\n/);
}
exports.runSmoke=async function({mainWindow,widget,trayMenu,app}){
 const out=process.env.CLAUDIO_DESKTOP_REPORT,dir=path.dirname(out),checks=[],evidence=[];
 const js=code=>mainWindow.webContents.executeJavaScript(code,true),native=code=>widget.lyricsWindow.webContents.executeJavaScript(code,true);
 const check=(label,ok)=>{if(label==='长句竖排自适应但不超出屏幕')evidence.push({label,bounds:widget.lyricsWindow.getBounds(),area:widget.lyricsArea()});checks.push({label,ok:!!ok});console.log((ok?'PASS ':'FAIL ')+label)};
 const wait=async code=>{for(let i=0;i<100;i++){if(await js(code))return;await delay(35)}throw Error('等待界面超时: '+code)};
 const until=async predicate=>{for(let i=0;i<100;i++){if(await predicate())return;await delay(35)}throw Error('等待歌词状态超时')};
 const click=async selector=>{
  const p=await native(`(()=>{const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}})()`);
  const wc=widget.lyricsWindow.webContents;wc.sendInputEvent({type:'mouseMove',...p});wc.sendInputEvent({type:'mouseDown',button:'left',clickCount:1,...p});wc.sendInputEvent({type:'mouseUp',button:'left',clickCount:1,...p});await delay(150);
 };
 const hitCheck=async label=>{
  const b=widget.lyricsWindow.getBounds(),lyricHandle=widget.lyricsWindow.getNativeWindowHandle().readBigUInt64LE().toString();
  const controls=await native("[...document.querySelectorAll('.lyric-tools button,#lyrics-resize')].map(e=>{const r=e.getBoundingClientRect();return {id:e.id,x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}})");
  const hits=process.platform==='win32'?nativeHits(controls.map(p=>widget.screen.dipToScreenPoint({x:b.x+p.x,y:b.y+p.y}))):[];
  evidence.push({label,lyricHandle,mainHandle:mainWindow.getNativeWindowHandle().readBigUInt64LE().toString(),controls,hits,bounds:b});
  if(process.platform==='win32')check(label+'：所有歌词按钮和缩放手柄都命中歌词窗口',hits.every(h=>h===lyricHandle));
 };
 try{
  if(process.env.CLAUDIO_EXPECTED_ASAR_SHA256){
   const actual=require('node:crypto').createHash('sha256').update(require('original-fs').readFileSync(app.getAppPath())).digest('hex');
   check('实际便携包与已审计归档逐字节一致',actual===process.env.CLAUDIO_EXPECTED_ASAR_SHA256);
  }
  await js("document.getElementById('music-audio').muted=true;document.querySelector('[data-panel=chat]').click();document.getElementById('chat-input').focus()");await delay(300);
  // Exercise the real audio element and decoder with an isolated local WAV, never online music.
  const wav=Buffer.from(fs.readFileSync(path.join(process.env.CLAUDIO_DESKTOP_DATA,'radio','music','low.wav')).subarray(0,44+22050*2*2));wav.writeUInt32LE(wav.length-8,4);wav.writeUInt32LE(wav.length-44,40);
  await js("(async()=>{const bytes=Uint8Array.from(atob("+JSON.stringify(wav.toString('base64'))+"),c=>c.charCodeAt(0));const a=document.getElementById('music-audio');a.muted=true;a.src=URL.createObjectURL(new Blob([bytes],{type:'audio/wav'}));a.loop=true;await a.play()})()");
  await wait("!document.getElementById('music-audio').paused&&document.getElementById('music-audio').currentTime>0");
  widget.setLyricsOrientation('vertical');widget.setLyricsVisible(true);
  const box=await js("(()=>{const r=document.getElementById('popout-card').getBoundingClientRect();return {x:r.x,y:r.y}})()"),m=mainWindow.getBounds();
  widget.dockPosition={x:Math.round(m.x+box.x+15),y:Math.round(m.y+box.y+15)};widget.dockSize={width:124,height:390};widget.placeLyrics();await delay(300);
  await hitCheck('歌词窗刚显示时');mainWindow.focus();widget.layout();await delay(400);await hitCheck('聊天输入获得焦点后');
  check('歌词为原生拥有窗口，仍不抢键盘焦点',widget.lyricsWindow.getParentWindow()===mainWindow&&!widget.lyricsWindow.isFocusable());
  await click('#lyrics-direction');await until(()=>widget.lyrics.orientation==='horizontal');
  check('点击歌词条切换横排，同步设置与播放卡',await js("document.getElementById('dock-orientation').value==='horizontal'&&document.getElementById('lyrics-orientation').textContent.includes('横向')"));
  mainWindow.focus();widget.layout();await delay(200);await hitCheck('横排且主界面获得焦点时');
  await click('#lyrics-style');await until(()=>widget.lyrics.frameless);
  await delay(400);check('背景按钮切换无框后，播放更新不覆盖选择',widget.lyrics.frameless&&await js("document.getElementById('dock-style').textContent==='磨砂'"));
  mainWindow.focus();widget.layout();await delay(150);await hitCheck('无框且音乐播放时');
  await click('#lyrics-direction');await until(()=>widget.lyrics.orientation==='vertical');
  check('无框模式可切回竖排',await native("document.body.dataset.orientation==='vertical'"));
  await click('#lyrics-open');await wait("document.body.dataset.panel==='visual'");check('歌词条展开按钮打开氛围卡',widget.panel==='visual');
  await click('#lyrics-close');check('关闭按钮只隐藏歌词，不暂停音乐',!widget.lyricsWindow.isVisible()&&await js("!document.getElementById('music-audio').paused"));
  widget.setLyricsOrientation('horizontal');await until(()=>native("document.body.dataset.orientation==='horizontal'"));
  await require('./lyrics-controls-smoke.cjs').testLyricsControls({js,wait,check,widget,trayMenu,out});
  await require('./lyrics-scale-smoke.cjs').testLyricsScale({widget,check,out});
  check('测试结束音乐仍在播放',await js("!document.getElementById('music-audio').paused"));
  if(process.env.CLAUDIO_QA_NATIVE_LYRICS==='1'){
   widget.setLyricsOrientation('vertical');widget.resizeLyrics({width:140,height:460});widget.dockPosition={x:m.x+box.x+15,y:m.y+box.y+15};widget.placeLyrics();widget.setLyricsVisible(true);
   mainWindow.setTitle('Claudio 歌词交互验收（隔离测试）');await js("document.querySelector('[data-panel=chat]').click();document.getElementById('chat-input').focus()");
   const before=widget.lyricsWindow.getBounds(),actions=[],gestures=[];
   const action=(e,a)=>{if(e.sender===widget.lyricsWindow.webContents)actions.push(a)};
   const gesture=(e,data)=>{if(e.sender===widget.lyricsWindow.webContents&&data.phase==='start')gestures.push(data.kind)};
   widget.ipcMain.on('widget:lyrics-action',action);widget.ipcMain.on('widget:lyrics-gesture',gesture);
   fs.writeFileSync(path.join(dir,'native-ready.json'),JSON.stringify({before,main:mainWindow.getBounds()}));
   for(let i=0;i<1200&&!fs.existsSync(path.join(dir,'native-finish'));i++){
    fs.writeFileSync(path.join(dir,'native-state.json'),JSON.stringify({bounds:widget.lyricsWindow.getBounds(),orientation:widget.lyrics.orientation,frameless:widget.lyrics.frameless,visible:widget.lyricsWindow.isVisible(),panel:widget.panel,actions,gestures}));await delay(100);
   }
   widget.ipcMain.removeListener('widget:lyrics-action',action);widget.ipcMain.removeListener('widget:lyrics-gesture',gesture);
   const after=widget.lyricsWindow.getBounds();check('真实鼠标触发歌词按钮',actions.includes('orientation'));check('真实鼠标可拖动位置和缩放',gestures.includes('move')&&gestures.includes('resize'));
   fs.writeFileSync(path.join(dir,'native-final.json'),JSON.stringify({before,after,actions,gestures}));
  }
 }catch(error){fs.writeFileSync(out,JSON.stringify({ok:false,error:String(error.stack||error),checks,evidence},null,2));throw error}
 fs.writeFileSync(path.join(dir,'native-hit-evidence.json'),JSON.stringify(evidence,null,2));
 fs.writeFileSync(out,JSON.stringify({ok:checks.every(c=>c.ok),checks,evidence},null,2));
};
