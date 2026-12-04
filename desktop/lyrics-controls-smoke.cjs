const fs=require('node:fs'),path=require('node:path');
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
exports.testLyricsControls=async function({js,wait,check,widget,trayMenu,out}){
 const original={...widget.lyrics},size={...widget.dockSize},position=widget.dockPosition&&{...widget.dockPosition},layouts=structuredClone(widget.dockLayouts),bases=structuredClone(widget.dockScaleBases);
 const native=code=>widget.lyricsWindow.webContents.executeJavaScript(code,true);
 const ready=async code=>{for(let i=0;i<80;i++){if(await native(code))return;await pause(50)}throw Error('Lyrics timeout: '+code)};
 const capture=async name=>{await pause(250);fs.writeFileSync(path.join(path.dirname(out),name),(await widget.lyricsWindow.webContents.capturePage()).toPNG())};
 try{
  await js("if(document.body.dataset.panel!=='player')document.querySelector('[data-panel=player]').click()");await wait("document.body.dataset.panel==='player'");
  widget.setLyricsVisible(true);await native("document.getElementById('lyrics-close').click()");await wait("document.getElementById('lyrics-toggle').textContent==='显示桌面歌词'");
  check('关闭歌词后播放卡保留明显的重开入口',!widget.lyricsWindow.isVisible()&&await js("document.getElementById('lyrics-toggle').checkVisibility()"));
  await js("document.getElementById('lyrics-toggle').click()");await wait("document.getElementById('lyrics-toggle').getAttribute('aria-pressed')==='true'");
  check('播放卡一键重新显示独立桌面歌词',widget.lyricsWindow.isVisible());
  await js("document.getElementById('lyrics-orientation').click()");await ready("document.body.dataset.orientation==='vertical'");
  widget.updateLyrics({current:'愿你在每个夜晚都能听见温柔的回声',next:'下一句也会随音乐同步出现'});await ready("document.getElementById('desktop-lyric-current').textContent.includes('温柔')");
  await capture('lyrics-vertical.png');
  check('竖向歌词真实竖排且工具栏完整可点',await native("getComputedStyle(document.getElementById('desktop-lyric-current')).writingMode==='vertical-rl'&&[...document.querySelectorAll('.lyric-tools button')].every(b=>{const r=b.getBoundingClientRect();return r.left>=0&&r.right<=innerWidth&&r.top>=0&&r.bottom<=innerHeight})"));
  check('竖向歌词窗口呈竖长形并保持在显示器内',(()=>{const b=widget.lyricsWindow.getBounds(),a=widget.lyricsArea();return b.height>b.width&&b.x>=a.x&&b.y>=a.y&&b.x+b.width<=a.x+a.width&&b.y+b.height<=a.y+a.height})());
  await native("document.getElementById('lyrics-direction').click()");await ready("document.body.dataset.orientation==='horizontal'");await wait("document.getElementById('dock-orientation').value==='horizontal'");await capture('lyrics-horizontal.png');
  check('歌词条自身可切回横向并同步主界面方向',await native("getComputedStyle(document.getElementById('desktop-lyric-current')).writingMode==='horizontal-tb'"));
  widget.hide();trayMenu.getMenuItemById('lyrics-show').click();await pause(100);
  check('插件隐藏到托盘后也能从真实托盘菜单重新打开歌词',widget.lyricsWindow.isVisible()&&widget.lyrics.visible&&!widget.userHidden);
  trayMenu.getMenuItemById('lyrics-vertical').click();await ready("document.body.dataset.orientation==='vertical'");
  check('托盘竖向显示菜单连接同一歌词窗口',widget.lyrics.orientation==='vertical');
  widget.updateLyrics({current:'这是一句用于检查长歌词自动延长以及超出屏幕后换列展示的歌词'.repeat(4)});await pause(700);
  // Windows can round size by one DIP at 125%; still require actual bounds inside work area.
  check('长句竖排自适应但不超出屏幕',(()=>{const b=widget.lyricsWindow.getBounds(),a=widget.lyricsArea();return b.width<=a.width-15&&b.height<=a.height-15&&b.x>=a.x&&b.y>=a.y&&b.x+b.width<=a.x+a.width&&b.y+b.height<=a.y+a.height})());
  await capture('lyrics-vertical-long.png');widget.save();const saved=JSON.parse(fs.readFileSync(widget.stateFile,'utf8'));
  check('歌词方向与两种尺寸写入本机窗口状态',saved.lyrics.orientation==='vertical'&&!!saved.lyrics.layouts.horizontal&&!!saved.lyrics.layouts.vertical);
 }finally{
  widget.lyrics=original;widget.dockSize=size;widget.dockPosition=position;widget.dockLayouts=layouts;widget.dockScaleBases=bases;widget.show();widget.placeLyrics();widget.emitLyrics();widget.emitLayout();widget.setLyricsVisible(original.visible);await pause(150);
 }
};
