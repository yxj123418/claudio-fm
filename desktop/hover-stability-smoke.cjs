const fs=require('node:fs'),path=require('node:path');
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
exports.testHoverStability=async function({mainWindow,widget,check,out}){
 const js=code=>mainWindow.webContents.executeJavaScript(code,true);
 const saved={anchor:{...widget.anchor},edge:widget.edge};const evidence=[],transitionChecks=[];
 const wait=async predicate=>{for(let i=0;i<80;i++){if(await predicate())return;await delay(20)}throw Error('Hover stability state did not settle')};
 const move=point=>{const bounds=mainWindow.getBounds();mainWindow.webContents.sendInputEvent({type:'mouseMove',x:Math.round(point.x-bounds.x),y:Math.round(point.y-bounds.y)})};
 const sample=async()=>{const bounds=mainWindow.getBounds(),data=await js("(()=>{const e=document.getElementById('edge-pill'),r=e.getBoundingClientRect();return{rail:{x:r.x,y:r.y,width:r.width,height:r.height},transform:getComputedStyle(e).transform,panel:document.body.dataset.panel,burst:!document.getElementById('burst-canvas').hidden,items:[...e.querySelectorAll('.pill-item')].map(e=>{const r=e.querySelector('.ring-wrap').getBoundingClientRect();return{name:e.dataset.panel,x:r.x+r.width/2,y:r.y+r.height/2,width:r.width,height:r.height}})}})()");data.rail.x+=bounds.x;data.rail.y+=bounds.y;for(const item of data.items){item.x+=bounds.x;item.y+=bounds.y}return data};
 const measure=async(base,point,ms=400)=>{const samples=[];for(let t=0;t<ms;t+=20){move(point);await delay(20);samples.push(await sample())}return{samples,maxRailDrift:Math.max(...samples.flatMap(s=>['x','y','width','height'].map(k=>Math.abs(s.rail[k]-base.rail[k]))))}};
 try{
  for(const edge of ['left','right','top','bottom','free']){
   mainWindow.webContents.sendInputEvent({type:'mouseMove',x:1,y:1});await js("document.getElementById('card-close').click()");await wait(()=>!widget.entryBurst&&widget.panel===null);
   const a=widget.area(),cursor=widget.screen.getCursorScreenPoint();widget.edge=edge==='free'?null:edge;widget.anchor={x:cursor.x<a.x+a.width/2?a.x+a.width-550:a.x+100,y:cursor.y<a.y+a.height/2?a.y+a.height-500:a.y+100};widget.hover=false;widget.layout();await wait(async()=>{const s=await sample();return Math.abs(s.rail.x-widget.anchor.x-12)<.75&&Math.abs(s.rail.y-widget.anchor.y-8)<.75});
   const base=await sample();const outside={x:base.rail.x-4,y:base.rail.y+base.rail.height/2};
   const near=await measure(base,outside,200);evidence.push({edge,stage:'outside',base,...near});check(edge+'侧鼠标尚未接触时整个胶囊保持静止且不展开面板',near.maxRailDrift<.75&&near.samples.every(s=>s.panel==='closed'&&!s.burst));
   const padding={x:base.rail.x+2,y:base.rail.y+base.rail.height/2};
   const shell=await measure(base,padding);evidence.push({edge,stage:'shell',...shell});fs.writeFileSync(path.join(path.dirname(out),'hover-stability.json'),JSON.stringify(evidence,null,2));
   check(edge+'侧鼠标掠过边框空白不缩放、不抖动整个胶囊',shell.maxRailDrift<.75&&shell.samples.every(s=>s.panel==='closed'&&!s.burst));
   const entry=base.items.find(i=>i.name==='volume');const opened=await measure(base,entry,500);evidence.push({edge,stage:'entry',...opened});
   check(edge+'侧真实触碰入口仍保留局部粒子反馈',opened.samples.some(s=>s.burst));
   const surroundingDrift=Math.max(...opened.samples.flatMap(s=>s.items.filter(i=>i.name!=='volume').map(i=>{const b=base.items.find(x=>x.name===i.name);return Math.hypot(i.x-b.x,i.y-b.y)})));
   check(edge+'侧真实悬停音量入口后仅对应面板展开，胶囊及其他图标不位移',opened.maxRailDrift<.75&&surroundingDrift<.75&&opened.samples.at(-1).panel==='volume');
   // Cover the frames the old test missed: native card shrink and the delayed
   // burst-margin release while the pointer is already outside the widget.
   const nativeBefore=mainWindow.getBounds(),nativeChanges=[];
   const recordBounds=()=>{const b=mainWindow.getBounds();if(['x','y','width','height'].some(k=>b[k]!==nativeBefore[k]))nativeChanges.push(b)};
   mainWindow.on('move',recordBounds);mainWindow.on('resize',recordBounds);
   await js(`(()=>{window.__hoverFrames=[];window.__hoverRecording=true;const frame=()=>{const r=document.getElementById('edge-pill').getBoundingClientRect();window.__hoverFrames.push({x:screenX+r.x,y:screenY+r.y,width:r.width,height:r.height});if(window.__hoverRecording)requestAnimationFrame(frame)};requestAnimationFrame(frame)})()`);
   move(outside);await delay(1050);
   const frames=await js('window.__hoverRecording=false;window.__hoverFrames');
   mainWindow.removeListener('move',recordBounds);mainWindow.removeListener('resize',recordBounds);
   const transientDrift=Math.max(...frames.flatMap(r=>['x','y','width','height'].map(k=>Math.abs(r[k]-base.rail[k]))));
   evidence.push({edge,stage:'leave-and-delayed-burst-release',nativeBefore,nativeChanges,transientDrift,frames});
   fs.writeFileSync(path.join(path.dirname(out),'hover-stability.json'),JSON.stringify(evidence,null,2));
   transitionChecks.push([edge+'侧鼠标离开后逐帧入口位置不跳变',frames.length>15&&transientDrift<.75]);
   transitionChecks.push([edge+'侧收起面板和粒子定时结束不移动或裁剪原生窗口',nativeChanges.length===0]);
   await js("document.querySelector('.pill-item[data-panel=volume]').click()");
   await wait(()=>widget.panel==='volume');
   const card=await js("(()=>{const r=document.getElementById('popout-card').getBoundingClientRect();return{x:screenX+r.x+r.width/2,y:screenY+r.y+55}})()");
   move(card);await wait(()=>!widget.ignoring);
   await js("document.getElementById('card-close').click()");
   // Native close IPC and renderer hit-testing finish independently. Wait for
   // both target states, not a stale 'ignoring' value from before the close.
   await wait(()=>widget.panel===null&&widget.ignoring);
   check(edge+'侧指针不移动关闭面板后原透明位置立即穿透桌面',widget.panel===null&&widget.ignoring);


  }
  for(const [name,passed] of transitionChecks)check(name,passed);
 }finally{fs.writeFileSync(path.join(path.dirname(out),'hover-stability.json'),JSON.stringify(evidence,null,2));await js("document.getElementById('card-close').click()");mainWindow.webContents.sendInputEvent({type:'mouseMove',x:1,y:1});await wait(()=>!widget.entryBurst);widget.edge=saved.edge;widget.anchor=saved.anchor;widget.hover=false;widget.layout()}
};
exports.runSmoke=async context=>{const checks=[],out=process.env.CLAUDIO_DESKTOP_REPORT;try{await exports.testHoverStability({...context,out,check:(name,on)=>{if(!on)throw Error(name);checks.push(name)}});fs.writeFileSync(out,JSON.stringify({ok:true,checks},null,2))}catch(error){fs.writeFileSync(out,JSON.stringify({ok:false,error:String(error.stack||error),checks},null,2));throw error}};
