const fs=require('node:fs'),path=require('node:path');
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
exports.runSmoke=async function({mainWindow,widget,app}){
 const out=process.env.CLAUDIO_DESKTOP_REPORT,dir=path.dirname(out),native=code=>widget.lyricsWindow.webContents.executeJavaScript(code,true);
 const live=widget.updateLyrics;widget.updateLyrics=function(data){const clean={...data};delete clean.current;delete clean.next;delete clean.frameless;return live.call(this,clean)};
 app.on('before-quit',()=>fs.appendFileSync(path.join(dir,'drag-events.log'),'quit\n'));
 widget.lyricsWindow.on('hide',()=>fs.appendFileSync(path.join(dir,'drag-events.log'),'hide\n'));
 widget.lyricsWindow.webContents.on('console-message',event=>{if(event.level==='error')fs.appendFileSync(path.join(dir,'drag-events.log'),event.message+'\n')});
 mainWindow.hide();widget.setLyricsVisible(true);widget.lyricsWindow.setFocusable(true);widget.lyricsWindow.show();widget.lyricsWindow.focus();widget.lyricsWindow.setTitle('Claudio 歌词拖拽测试（隔离数据）');widget.resizeLyrics({width:500,height:110});widget.dockPosition={x:400,y:260};widget.placeLyrics();
 live.call(widget,{current:'苦心选中今天想牵你回家',next:'请抓住歌词、空白处拖动，按钮不应触发移动',frameless:true});
 await delay(800);const before=widget.lyricsWindow.getBounds();const record=()=>fs.writeFileSync(path.join(dir,'drag-state.json'),JSON.stringify({before,now:widget.lyricsWindow.getBounds(),gesture:widget.lyricGesture||null}));widget.lyricsWindow.on('move',record);record();
 fs.writeFileSync(path.join(dir,'drag-ready.json'),JSON.stringify({before,title:'Claudio 歌词拖拽测试（隔离数据）'}));
 for(let i=0;i<1400&&!fs.existsSync(path.join(dir,'drag-finish'));i++)await delay(100);
 const after=widget.lyricsWindow.getBounds();fs.writeFileSync(path.join(dir,'drag-state.json'),JSON.stringify({before,now:after}));
 fs.writeFileSync(path.join(dir,'drag-native.png'),(await widget.lyricsWindow.webContents.capturePage()).toPNG());
 const moved=Math.abs(after.x-before.x)>20||Math.abs(after.y-before.y)>20;
 fs.writeFileSync(out,JSON.stringify({ok:moved,before,after,checks:moved?['真实鼠标从歌词空白处拖动，窗口位置发生变化']:[],error:moved?null:'真实鼠标拖拽歌词空白区域后，窗口没有移动'},null,2));
};
