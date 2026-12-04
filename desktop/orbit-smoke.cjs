const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {nativeImage,dialog}=require('electron');
const delay=ms=>new Promise(r=>setTimeout(r,ms));
exports.runSmoke=async({app,mainWindow,widget,origin,token})=>{
 const out=process.env.CLAUDIO_DESKTOP_REPORT,checks=[],errors=[];
 const js=code=>mainWindow.webContents.executeJavaScript(code,true),check=(name,value)=>{assert.ok(value,name);checks.push(name);};
 const wait=async code=>{for(let i=0;i<180;i++){if(await js(code))return;await delay(100);}throw Error('timeout '+code);};
 const post=async(route,body)=>{const r=await fetch(origin+route,{method:'POST',headers:{'X-Claudio-Token':token,'Content-Type':'application/json'},body:JSON.stringify(body)});assert.equal(r.status,200);return r.json();};
 const get=async route=>(await fetch(origin+route,{headers:{'X-Claudio-Token':token}})).json();
 const capture=async name=>fs.writeFileSync(path.join(path.dirname(out),name),(await mainWindow.webContents.capturePage()).toPNG());
 const oldDialog=dialog.showOpenDialog;
 mainWindow.webContents.on('console-message',(_e,level,message)=>{if(level>=2)errors.push(message);});
 try{
  await wait("!!document.querySelector('[data-panel=visual]')");
  await js("document.querySelector('[data-panel=visual]').click();document.getElementById('music-audio').play().catch(()=>{});void 0");
  await wait("document.getElementById('music-terrain').dataset.gpuReady==='true'&&document.getElementById('music-terrain').dataset.active==='true'");
  check('新场景使用唯一3D后端，真实音乐已接入',await js("document.getElementById('music-terrain').dataset.renderer==='webgl-orbit-warp'&&document.querySelectorAll('#music-terrain').length===1"));
  await delay(700);await capture('orbit-compact.png');
  await require('./rhythm-smoke.cjs').testRhythm({js,wait,check,out});
  const originals=path.join(path.dirname(out),'photos');fs.mkdirSync(originals,{recursive:true});const photos=[];
  for(const [name,w,h]of [['landscape',600,380],['portrait',320,540]]){const pixels=Buffer.alloc(w*h*4);for(let y=0;y<h;y++)for(let x=0;x<w;x++){const i=(y*w+x)*4;pixels[i]=Math.round(45+150*x/w);pixels[i+1]=Math.round(55+135*y/h);pixels[i+2]=name==='landscape'?165:80;pixels[i+3]=255;}const file=path.join(originals,name+'.png');fs.writeFileSync(file,nativeImage.createFromBitmap(pixels,{width:w,height:h}).toPNG());photos.push(file);}
  dialog.showOpenDialog=async()=>({canceled:false,filePaths:photos});
  await js("document.getElementById('open-settings').click()");await wait("document.getElementById('config-form').dataset.loaded==='true'");
  await js("document.getElementById('settings-album').open=true;document.getElementById('album-add-files').click()");await wait("document.querySelectorAll('.album-item').length===2");
  const album=await get('/api/album');await post('/api/album',{options:{enabled:true,cycle:true,mode:'ordered',intervalSec:5,paused:false,selectedId:album.items[0].id}});
  await js("dispatchEvent(new Event('claudio-album-updated'));document.querySelector('[data-panel=visual]').click()");
  await wait("document.getElementById('music-terrain').dataset.photoId==="+JSON.stringify(album.items[0].id));
  check('图片按原比例展示，不裁掉首尾',await js("Math.abs(Number(document.getElementById('music-terrain').dataset.photoAspect)-600/380)<.01"));
  await capture('orbit-landscape.png');
  await wait("document.getElementById('music-terrain').dataset.photoId==="+JSON.stringify(album.items[1].id));
  check('原相册轮播继续驱动3D照片，音乐不中断',await js("!document.getElementById('music-audio').paused&&Math.abs(Number(document.getElementById('music-terrain').dataset.photoAspect)-320/540)<.01"));
  await post('/api/album',{options:{paused:true}});await js("dispatchEvent(new Event('claudio-album-updated'))");await delay(1000);
  await js("document.getElementById('visual-immersive').click()");await wait("document.body.classList.contains('immersive')");await delay(1000);
  const screen=mainWindow.getBounds();check('沉浸式为真实桌面大窗口，不是手机窄屏',screen.width>800&&screen.height>500);
  await capture('orbit-immersive.png');
  check('时钟、退出键、歌词仍在原入口',await js("!!document.getElementById('hud-clock').textContent&&!!document.querySelector('.immersive-exit')&&!!document.getElementById('lyrics')"));
  const perf=await js("new Promise(resolve=>{const c=document.getElementById('music-terrain'),a=Number(c.dataset.frames);const t=performance.now();setTimeout(()=>resolve({fps:(Number(c.dataset.frames)-a)*1000/(performance.now()-t),pixels:c.width*c.height,data:{...c.dataset}}),2000)})");check('全屏渲染像素预算受控',perf.pixels<=2306000);check('全屏能持续绘制真实音乐帧',perf.fps>=14);
  await js("document.querySelector('.immersive-exit').click();document.getElementById('music-audio').pause()");await wait("document.getElementById('music-terrain').dataset.moving==='false'");await delay(1000);
  const still=await js("document.getElementById('music-terrain').toDataURL()");await delay(500);check('暂停时完全静止，不制造假律动',still===await js("document.getElementById('music-terrain').toDataURL()"));
  await js("document.querySelector('[data-panel=player]').click()");await delay(300);const hiddenFrames=await js("document.getElementById('music-terrain').dataset.frames");await delay(500);check('隐藏氛围窗后停止GPU绘制',hiddenFrames===await js("document.getElementById('music-terrain').dataset.frames"));
  await js("document.querySelector('[data-panel=visual]').click();window.__gl=document.getElementById('music-terrain').getContext('webgl');window.__loss=window.__gl.getExtension('WEBGL_lose_context');window.__loss.loseContext()");await wait("document.getElementById('music-terrain').dataset.gpuReady==='false'");
  check('GPU丢失时相册静态降级',await js("document.getElementById('music-terrain').style.backgroundImage.startsWith('url(')"));await delay(200);await js("window.__loss.restoreContext()");await wait("document.getElementById('music-terrain').dataset.gpuReady==='true'");
  check('GPU恢复重建成功、无GL错误',await js("window.__gl.getError()===0&&document.getElementById('music-terrain').style.backgroundImage==='none'"));
  const resources=await js("(async()=>{const {MusicVisualizer}=await import('/audio-visualizer.js');const c=document.createElement('canvas');c.width=c.height=120;const temp=new MusicVisualizer(new Audio(),c,null);const gl=temp.gl;const live=new Set([temp.currentPhoto.texture]);const create=gl.createTexture.bind(gl),remove=gl.deleteTexture.bind(gl);gl.createTexture=()=>{const t=create();live.add(t);return t};gl.deleteTexture=t=>{live.delete(t);return remove(t)};const img=document.createElement('canvas');img.width=20;img.height=12;img.getContext('2d').fillRect(0,0,20,12);for(let i=0;i<12;i++)await temp.setPhoto(img.toDataURL(),'qa-'+i);const peak=live.size,buffers=[...temp.buffers],programs=[...temp.programs];temp.destroy();return {peak,live:live.size,buffersFreed:buffers.every(b=>!gl.isBuffer(b)),programsFreed:programs.every(p=>!gl.isProgram(p)),destroyed:temp.destroyed}})()");
  check('连续换图最多保留两张纹理，销毁释放全部GPU资源',resources.peak<=2&&resources.live===0&&resources.buffersFreed&&resources.programsFreed&&resources.destroyed);
  fs.writeFileSync(out,JSON.stringify({ok:true,checks,perf,errors},null,2));console.log('ORBIT_SMOKE_OK '+out);
 }catch(error){await capture('failure.png').catch(()=>{});fs.writeFileSync(out,JSON.stringify({ok:false,checks,error:error.stack||String(error),errors,runtime:await js("({...document.getElementById('music-terrain')?.dataset})").catch(()=>null)},null,2));throw error;}
 finally{dialog.showOpenDialog=oldDialog;}
};
