const fs=require('node:fs'),path=require('node:path');
const delay=ms=>new Promise(r=>setTimeout(r,ms));
exports.runSmoke=async({mainWindow,widget})=>{
 const out=process.env.CLAUDIO_DESKTOP_REPORT,checks=[],measurements=[];
 const js=code=>mainWindow.webContents.executeJavaScript(code,true);
 const check=(name,ok)=>{checks.push({name,ok:Boolean(ok)});if(!ok)throw Error(name)};
 const capture=async name=>fs.writeFileSync(path.join(path.dirname(out),name),(await mainWindow.webContents.capturePage()).toPNG());
 try{
  await js("document.querySelector('.pill-item[data-panel=visual]').click();document.getElementById('music-audio').pause()");await delay(200);
  const compactBounds=mainWindow.getBounds(),anchor={...widget.anchor},edge=widget.edge;
  widget.setImmersive(true);await delay(650);
  // Reach the real instance through its existing resize call, without shipping a debug global.
  await js(`(async()=>{const {MusicVisualizer}=await import('/audio-visualizer.js');const resize=MusicVisualizer.prototype.resize;MusicVisualizer.prototype.resize=function(){window.stageQA=this;return resize.call(this)};window.dispatchEvent(new Event('resize'));MusicVisualizer.prototype.resize=resize;window.stageErrors=[];window.addEventListener('error',e=>stageErrors.push(e.message))})()`);
  const read=()=>js(`(()=>{const v=stageQA,c=v.canvas,r=c.getBoundingClientRect();return{viewport:[innerWidth,innerHeight],canvas:{x:r.x,y:r.y,width:r.width,height:r.height},bounds:v.bounds,gpu:c.dataset.gpuReady,gpuError:c.dataset.gpuError,frames:v.frames,clockBackground:getComputedStyle(document.querySelector('.clock-stage')).backgroundColor,pointer:c.dataset.pointerActive,bursts:c.dataset.pointerBursts,glError:v.gl.getError()}})()`);
  const m=await read();measurements.push(m);await capture('fullscreen.png');
  check('全屏画布覆盖四边',Math.abs(m.canvas.x)<1&&Math.abs(m.canvas.y)<1&&Math.abs(m.canvas.width-m.viewport[0])<1&&Math.abs(m.canvas.height-m.viewport[1])<1);
  check('时钟区域不再保留黑带',m.bounds.top===0&&m.bounds.effectHeight===m.canvas.height);
  check('时钟保持透明叠加',m.clockBackground==='rgba(0, 0, 0, 0)');check('WebGL初始化正常',m.gpu==='true'&&m.glError===0);
  const x=Math.round(m.viewport[0]*.72),y=Math.round(m.viewport[1]*.36);
  mainWindow.webContents.sendInputEvent({type:'mouseMove',x,y});await delay(80);
  mainWindow.webContents.sendInputEvent({type:'mouseDown',button:'left',clickCount:1,x,y});
  mainWindow.webContents.sendInputEvent({type:'mouseUp',button:'left',clickCount:1,x,y});await delay(50);
  // Hidden diagnostic windows can have throttled rAF. Advance the production frame once.
  await js('cancelAnimationFrame(stageQA.frameId);stageQA.frame(performance.now())');
  const moved=await read();measurements.push(moved);
  check('原生鼠标移动到达舞台',moved.pointer==='true');check('原生点击触发粒子扩散',Number(moved.bursts)>0);
  const pixels=await js(`(()=>{
    const v=stageQA,gl=v.gl,w=v.canvas.width,h=v.canvas.height,read=()=>{const p=new Uint8Array(w*h*4);gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,p);return p};
    if(v.glyph)v.glyph.started=performance.now()-3000;
    v.pointer.bursts[0].age=.32;v.pointer.update(0);
    const draw=v.drawInteraction;v.drawInteraction=()=>{};v.draw();const plain=read();v.drawInteraction=draw;v.draw();const effect=read();
    let changed=0;for(let i=0;i<effect.length;i+=4)if(Math.abs(effect[i]-plain[i])+Math.abs(effect[i+1]-plain[i+1])+Math.abs(effect[i+2]-plain[i+2])>12)changed++;
    const corners=[[8,8],[w-9,8],[8,h-9],[w-9,h-9]].map(([x,y])=>effect[(y*w+x)*4+3]);
    return {changed,corners,glError:gl.getError(),image:v.canvas.toDataURL()};
  })()`);
  fs.writeFileSync(path.join(path.dirname(out),'interaction-canvas.png'),Buffer.from(pixels.image.split(',')[1],'base64'));delete pixels.image;measurements.push({interaction:pixels});
  check('鼠标涟漪与火花真正写入GPU画面',pixels.changed>150);check('四角均有场景像素而非透明留边',pixels.corners.every(a=>a>220));check('交互绘制无GL错误',pixels.glError===0);
  check('场景交互不移动桌面窗口',JSON.stringify(mainWindow.getBounds())===JSON.stringify({x:widget.lastLayout.x,y:widget.lastLayout.y,width:widget.lastLayout.width,height:widget.lastLayout.height}));
  const lifecycle=await js(`(()=>{
    const v=stageQA,before=v.pointer.bursts.length;
    document.querySelector('.immersive-exit').dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,button:0,clientX:innerWidth-40,clientY:30}));
    const controlIgnored=v.pointer.bursts.length===before;
    v.pointerHost.dispatchEvent(new PointerEvent('pointerleave'));for(let i=0;i<60;i++)v.pointer.update(1/30);
    const settled=v.pointer.x===0&&v.pointer.y===0&&v.pointer.strength===0&&v.pointer.bursts.length===0;
    v.pointer.burst(.2,.1);v.pointer.update(.1,true);const reduced=v.pointer.bursts.length===0&&v.pointer.strength===0;
    v.audio.pause();const now=performance.now();for(let i=0;i<90;i++){cancelAnimationFrame(v.frameId);v.frame(now+i*40)}
    const frames=v.frames;for(let i=90;i<93;i++){cancelAnimationFrame(v.frameId);v.frame(now+i*40)}v.last=0
    const idleFrames=v.frames-frames;v.pointer.move(.2,.1);const hoverTime=now+4000;
    for(let i=0;i<90;i++){cancelAnimationFrame(v.frameId);v.frame(hoverTime+i*40)}const heldFrames=v.frames;
    for(let i=90;i<93;i++){cancelAnimationFrame(v.frameId);v.frame(hoverTime+i*40)}const hoverIdleFrames=v.frames-heldFrames;v.pointer.reset();v.last=0;
    return {controlIgnored,settled,reduced,idleFrames,hoverIdleFrames,errors:stageErrors};
  })()`);measurements.push({lifecycle});
  check('退出按钮不误触场景爆炸',lifecycle.controlIgnored);check('离开舞台自动归位并释放粒子',lifecycle.settled);check('减少动态效果关闭鼠标动画',lifecycle.reduced);check('无音乐无交互停止GPU重绘',lifecycle.idleFrames<=1);check('鼠标静置不产生持续重绘',lifecycle.hoverIdleFrames===0);check('渲染过程无脚本异常',lifecycle.errors.length===0);
  await js("document.querySelector('.immersive-exit').click()");await delay(350);
  check('退出沉浸恢复原插件尺寸',JSON.stringify(mainWindow.getBounds())===JSON.stringify(compactBounds));
  check('保留原吸附边和锚点',widget.edge===edge&&JSON.stringify(widget.anchor)===JSON.stringify(anchor));
  await capture('compact-restored.png');fs.writeFileSync(out,JSON.stringify({ok:true,checks,measurements},null,2));
 }catch(e){fs.writeFileSync(out,JSON.stringify({ok:false,error:e.stack,checks,measurements},null,2));throw e}
};
