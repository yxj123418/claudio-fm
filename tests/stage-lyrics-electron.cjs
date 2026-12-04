// Hidden, offline renderer regression. Run with Electron, not node --test.
const {app,BrowserWindow}=require('electron');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),http=require('node:http'),assert=require('node:assert/strict');
const root=process.env.CLAUDIO_STAGE_SOURCE_ROOT||path.resolve(__dirname,'..'),out=process.env.CLAUDIO_LYRIC_QA_DIR||fs.mkdtempSync(path.join(os.tmpdir(),'claudio-stage-lyrics-'));
fs.mkdirSync(out,{recursive:true});app.setPath('userData',path.join(out,'isolated-profile'));app.disableHardwareAcceleration();
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));let window,server;const errors=[],results=[];
const fixture=String.raw`
import {MusicVisualizer} from '/audio-visualizer.js';
import {LyricsView} from '/lyrics.js';
import {EdgeHud} from '/edge-hud.js';
import {makeLyricTexture} from '/stage-lyric-texture.js';
import {lyricStageLayers} from '/stage-scene.js';
Object.defineProperty(document,'hidden',{get:()=>false});
const audio=document.getElementById('music-audio'),lyrics=document.getElementById('lyrics');
window.visualizer=new MusicVisualizer(audio,document.getElementById('music-terrain'));
window.hud=new EdgeHud({audio,ttsAudio:new Audio(),visualizer,openSettings(){}});
window.lyricView=new LyricsView(audio,lyrics);hud.open('visual');document.body.classList.add('immersive');visualizer.resize();
// A generated landscape is a test texture, never a bundled/user album asset.
const photo=document.createElement('canvas');photo.width=photo.height=1024;
const ctx=photo.getContext('2d'),sky=ctx.createLinearGradient(0,0,0,1024);
sky.addColorStop(0,'#183951');sky.addColorStop(.46,'#ca8b75');sky.addColorStop(1,'#0c3344');ctx.fillStyle=sky;ctx.fillRect(0,0,1024,1024);
ctx.fillStyle='#ffdf9b';ctx.beginPath();ctx.arc(680,350,100,0,Math.PI*2);ctx.fill();
for(let i=0;i<5;i++){ctx.fillStyle=['#605775','#354f67','#234559','#12374b','#0b2336'][i];ctx.beginPath();ctx.moveTo(0,600+i*60);for(let x=0;x<=1024;x+=8)ctx.lineTo(x,550+i*72-Math.sin(x*.005+i)*68-Math.cos(x*.013+i)*28);ctx.lineTo(1024,1024);ctx.lineTo(0,1024);ctx.fill();}
await visualizer.setPhoto(photo.toDataURL(),'qa-landscape');
window.setLine=async(text,style={})=>{
 lyricView.rows=[{time:0,text},{time:10,text:'下一句 · Next line'}];lyricView.duration=20;lyrics.dataset.state='synced';lyricView.update(true);
 hud.prefs.lyricStyle={...hud.prefs.lyricStyle,...style};hud.lyrics();await new Promise(r=>setTimeout(r,120));
 visualizer.syncLyric();if(!visualizer.glyph)throw Error('Missing GPU lyric: '+JSON.stringify(visualizer.canvas.dataset));visualizer.glyph.started=performance.now()-2000;visualizer.draw();await new Promise(r=>setTimeout(r,60));
};
window.inspect=()=>{
 const row=lyrics.querySelector('.lyric-current'),mask=makeLyricTexture(row),gl=visualizer.gl;
 visualizer.glyph.started=performance.now()-2000;gl.depthMask(true);gl.clearColor(0,0,0,0);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);visualizer.drawLyric(false);
 const pixels=new Uint8Array(visualizer.canvas.width*visualizer.canvas.height*4);gl.readPixels(0,0,visualizer.canvas.width,visualizer.canvas.height,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
 let opaque=0,left=Infinity,right=-1,top=Infinity,bottom=-1;for(let i=3;i<pixels.length;i+=4)if(pixels[i]>200){opaque++;const p=(i-3)/4,x=p%visualizer.canvas.width,y=Math.floor(p/visualizer.canvas.width);left=Math.min(left,x);right=Math.max(right,x);top=Math.min(top,y);bottom=Math.max(bottom,y);}
 const result={text:row.textContent,visibility:getComputedStyle(row).visibility,fillVisibility:getComputedStyle(row.firstElementChild).visibility,
  gpu:visualizer.canvas.dataset.gpuReady,opaque,inkBounds:{left,right,top,bottom},glError:gl.getError(),lines:mask.lines,palette:visualizer.glyph.palette,
  textBox:row.getBoundingClientRect().toJSON(),maskBox:mask.rect,texture:[mask.source.width,mask.source.height],
  render:[visualizer.canvas.width,visualizer.canvas.height],particles:visualizer.glyph.count,layers:lyricStageLayers(visualizer.glyph.rect,visualizer.layout),aria:visualizer.canvas.getAttribute('aria-label')};visualizer.draw();return result;
};window.qaReady=true;
`;
async function run(){
 server=http.createServer((req,res)=>{
  const name=decodeURIComponent(new URL(req.url,'http://localhost').pathname.slice(1))||'index.html';
  if(name==='fixture.js'){res.setHeader('Content-Type','text/javascript');return res.end(fixture)}
  const file=path.resolve(root,'pwa',name);
  if(!file.startsWith(path.join(root,'pwa')+path.sep)||!fs.existsSync(file)||!fs.statSync(file).isFile()){res.writeHead(404);return res.end()}
  let body=fs.readFileSync(file);if(name==='index.html')body=body.toString().replace('/radio-runtime.js?v=3','/fixture.js');
  res.setHeader('Content-Type',name.endsWith('.js')?'text/javascript':name.endsWith('.css')?'text/css':name.endsWith('.html')?'text/html':'application/octet-stream');res.end(body);
 });await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 window=new BrowserWindow({show:false,width:571,height:388,useContentSize:true,webPreferences:{contextIsolation:true,nodeIntegration:false,sandbox:true,backgroundThrottling:false,offscreen:true}});
 window.webContents.on('console-message',details=>{if(details.level==='error')errors.push(details.message)});
 window.webContents.session.webRequest.onBeforeRequest((details,callback)=>callback({cancel:!details.url.startsWith('http://127.0.0.1:')&&!details.url.startsWith('data:')}));
 await window.loadURL('http://127.0.0.1:'+server.address().port);
 for(let i=0;i<100;i++){if(await window.webContents.executeJavaScript('window.qaReady===true'))break;await wait(30)}
 assert.ok(await window.webContents.executeJavaScript('window.qaReady===true'),'fixture ready');
 const cases=[
  {name:'widget-wall',size:[571,388],text:'今夜让音乐陪着你',style:{mode:'solid',color:'#ffffff'},immersive:false},
  {name:'reference-framing',size:[760,700],text:'Who will walk with me in the rain?',style:{mode:'gradient',gradientStart:'#ffffff',gradientEnd:'#869eff',angle:90,strokeWidth:.35}},
  {name:'compact-cjk',size:[400,560],text:'天空好想下雨',style:{mode:'solid',color:'#ffffff'}},
  {name:'landscape-cjk',size:[1000,620],text:'天空好想下雨',style:{mode:'solid',color:'#ffffff'}},
  {name:'portrait-long',size:[430,780],text:'当夜色慢慢落在城市的肩膀上，我想和你听完这首歌再一起回家。',style:{mode:'solid'}},
  {name:'wide-long',size:[1360,768],text:'A long lyric with punctuation, breathing room, 中文与 English — no missing glyphs.',style:{mode:'solid'}},
  {name:'gradient',size:[700,500],text:'流光与晚风',style:{mode:'gradient',gradientStart:'#22ffaa',gradientEnd:'#bb44ff',angle:130,strokeWidth:.5}},
  {name:'graphemes',size:[520,680],text:'Café e\u0301 · 星光 🌙🎵',style:{mode:'solid',color:'#fff4bf'}},
 ];
 for(const entry of cases){
  window.setContentSize(...entry.size);await window.webContents.executeJavaScript('document.body.classList.toggle("immersive",'+JSON.stringify(entry.immersive!==false)+');visualizer.resize()');await wait(100);
  await window.webContents.executeJavaScript('setLine('+JSON.stringify(entry.text)+','+JSON.stringify(entry.style)+')');
  const result=await window.webContents.executeJavaScript('inspect()');
  assert.equal(result.gpu,'true',entry.name);assert.equal(result.visibility,'hidden');assert.equal(result.fillVisibility,'hidden');
  assert.equal(result.text,entry.text);assert.equal(result.lines.map(x=>x.text).join(''),entry.text);assert.ok(result.opaque>50,'GPU must paint visible glyphs: '+entry.name);
  assert.equal(result.layers.length,2);assert.ok(result.layers[0].plane[2]<result.layers[1].plane[2]);assert.ok(result.layers[0].alpha>result.layers[1].alpha);assert.ok(result.inkBounds.left>0&&result.inkBounds.right<result.render[0]-1,'readable middle layer never clips');
  assert.equal(result.glError,0);assert.ok(result.texture[0]<=2048&&result.texture[1]<=1024&&result.texture[0]*result.texture[1]<=1052000);
  assert.ok(result.particles<=4200);assert.ok(result.aria.includes(entry.text));
  for(const line of result.lines){assert.ok(line.left>=result.textBox.left-1);assert.ok(line.right<=result.textBox.right+1,'line must not clip: '+entry.name)}
  results.push({name:entry.name,...result});
  await window.webContents.executeJavaScript('visualizer.dirty=true');await wait(1050);
  const frame=await window.webContents.executeJavaScript(`(()=>{visualizer.glyph.started=performance.now()-2000;visualizer.draw();return {image:visualizer.canvas.toDataURL(),age:performance.now()-visualizer.glyph.started,text:visualizer.glyph.text,rect:visualizer.canvas.getBoundingClientRect().toJSON()}})()`);
  assert.equal(frame.text,entry.text);assert.ok(frame.age>=2000);result.capture={age:frame.age,text:frame.text,rect:frame.rect};
  fs.writeFileSync(path.join(out,entry.name+'-canvas.png'),Buffer.from(frame.image.split(',')[1],'base64'));
  await wait(150);fs.writeFileSync(path.join(out,entry.name+'.png'),(await window.webContents.capturePage()).toPNG());
 }
 const locked=await window.webContents.executeJavaScript(`(()=>{const saved=visualizer.dynamics;visualizer.dynamics={...saved,bass:0,mid:0,treble:0,kick:0,shakeX:0,shakeY:0};const a=inspect();visualizer.dynamics={...saved,bass:1,mid:1,treble:1,kick:1,shakeX:10,shakeY:10};const b=inspect();visualizer.dynamics=saved;return {quiet:a.inkBounds,beat:b.inkBounds}})()`);
 assert.ok(Math.abs((locked.quiet.left+locked.quiet.right)-(locked.beat.left+locked.beat.right))<24,'shared-camera parallax stays readable, never shakes the window');results.push({name:'bounded-shared-camera',...locked});
 const stress=await window.webContents.executeJavaScript(`(async()=>{
  for(let i=0;i<16;i++){await setLine('切换第'+i+'句 · 新的旋律',{mode:i%2?'gradient':'solid'});if(visualizer.glyph.text!=='切换第'+i+'句 · 新的旋律')throw Error('Stale lyric')}
  let allocations=0;const original=visualizer.makeTexture.bind(visualizer);visualizer.makeTexture=(...args)=>{allocations++;return original(...args)};
  await new Promise(r=>setTimeout(r,180));allocations=0;await new Promise(r=>setTimeout(r,220));const idle=allocations;
  const before=visualizer.glyph.started;hud.prefs.lyricStyle.color='#44ffaa';hud.lyrics();await new Promise(r=>setTimeout(r,100));
  return {idleAllocations:idle,keptEntrance:visualizer.glyph.started===before,palette:visualizer.glyph.palette};
 })()`);
 console.log('Style churn',stress);assert.equal(stress.idleAllocations,0,'no per-frame rasterization');assert.ok(stress.keptEntrance);results.push({name:'line-style-churn',...stress});
 // Exercise the existing analyser->motion->shared-camera path; synthetic bins live in this isolated test only.
 const reactive=await window.webContents.executeJavaScript(`(async()=>{
  const old={context:visualizer.context,analyser:visualizer.analyser,data:visualizer.data},a=visualizer.audio;
  let playing=true,band='low';Object.defineProperty(a,'paused',{configurable:true,get:()=>!playing});
  Object.defineProperty(a,'ended',{configurable:true,get:()=>false});Object.defineProperty(a,'readyState',{configurable:true,get:()=>4});
  visualizer.context={state:'running',sampleRate:48000};visualizer.data=new Uint8Array(1024);
  visualizer.analyser={fftSize:2048,frequencyBinCount:1024,getByteFrequencyData(data){data.fill(0);const start=band==='low'?1:band==='mid'?30:260,end=band==='low'?10:band==='mid'?120:500;data.fill(210,start,end)}};
  const snapshots=[];
  for(const name of ['low','mid','high']){band=name;await new Promise(r=>setTimeout(r,220));snapshots.push({name,...visualizer.energy,phase:visualizer.phase})}
  playing=false;await new Promise(r=>setTimeout(r,1800));const paused={phase:visualizer.phase,frames:visualizer.frames,moving:visualizer.canvas.dataset.moving};
  await new Promise(r=>setTimeout(r,200));paused.stablePhase=visualizer.phase;paused.stableFrames=visualizer.frames;
  for(const key of ['paused','ended','readyState'])delete a[key];Object.assign(visualizer,old);
  return {snapshots,paused};
 })()`);
 assert.ok(reactive.snapshots[0].bass>.05);assert.ok(reactive.snapshots[1].mid>.05);assert.ok(reactive.snapshots[2].treble>.05);
 assert.equal(reactive.paused.phase,reactive.paused.stablePhase);assert.equal(reactive.paused.moving,'false');
 assert.equal(reactive.paused.frames,reactive.paused.stableFrames);results.push({name:'three-band-motion-and-pause',...reactive});
 const album=await window.webContents.executeJavaScript(`(async()=>{
  const portrait=document.createElement('canvas');portrait.width=720;portrait.height=1080;
  const c=portrait.getContext('2d');c.fillStyle='#957653';c.fillRect(0,0,720,1080);
  await visualizer.setPhoto(portrait.toDataURL(),'qa-portrait');const during=!!visualizer.previousPhoto;
  await new Promise(r=>setTimeout(r,1100));return {during,id:visualizer.currentPhoto.id,aspect:visualizer.canvas.dataset.photoAspect,settled:visualizer.previousPhoto===null};
 })()`);
 assert.ok(album.during);assert.ok(album.settled);assert.equal(album.id,'qa-portrait');assert.ok(Math.abs(Number(album.aspect)-2/3)<=1/1024,'aspect error is at most one resampled pixel');results.push({name:'album-crossfade-aspect',...album});
 const reduced=await window.webContents.executeJavaScript(`(()=>{Object.defineProperty(visualizer.reduced,'matches',{value:true,configurable:true});const result=inspect();delete visualizer.reduced.matches;return result})()`);
 console.log('Reduced motion',reduced.opaque);assert.ok(reduced.opaque>50);assert.equal(reduced.glError,0);results.push({name:'reduced-motion',opaque:reduced.opaque});
 await window.webContents.executeJavaScript("window.lossExtension=visualizer.gl.getExtension('WEBGL_lose_context');lossExtension.loseContext()");await wait(150);
 const fallback=await window.webContents.executeJavaScript("({gpu:visualizer.canvas.dataset.gpuReady,visibility:getComputedStyle(document.querySelector('#lyrics .lyric-current')).visibility,fill:getComputedStyle(document.querySelector('#lyrics .lyric-fill')).visibility})");
 assert.equal(fallback.gpu,'false');assert.equal(fallback.visibility,'visible');assert.equal(fallback.fill,'visible');results.push({name:'context-loss-fallback',...fallback});
 await window.webContents.executeJavaScript("lossExtension.restoreContext()");await wait(350);
 const restored=await window.webContents.executeJavaScript("visualizer.syncLyric();inspect()");assert.equal(restored.gpu,'true');assert.equal(restored.visibility,'hidden');assert.ok(restored.opaque>50);results.push({name:'context-restore',opaque:restored.opaque});
 assert.deepEqual(errors,[]);const report={passed:results.length,hiddenWindows:true,network:'loopback only',realUserData:false,results,errors};fs.writeFileSync(path.join(out,'results.json'),JSON.stringify(report,null,2));console.log(JSON.stringify({passed:report.passed,out,errors},null,2));
 await window.webContents.executeJavaScript('visualizer.destroy()');
}
app.whenReady().then(run).then(()=>{window?.destroy();server?.close();app.quit()}).catch(error=>{fs.writeFileSync(path.join(out,'failure.txt'),error.stack);console.error(error.stack);window?.destroy();server?.close();app.exit(1)});