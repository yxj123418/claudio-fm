const fs=require('node:fs'),path=require('node:path');
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
exports.runSmoke=async function({mainWindow,widget}){
 const checks=[],measurements=[],out=process.env.CLAUDIO_DESKTOP_REPORT;
 const js=code=>mainWindow.webContents.executeJavaScript(code,true);
 const check=(name,ok)=>{if(!ok)throw Error(name);checks.push(name)};
 const wait=async predicate=>{for(let i=0;i<100;i++){if(await predicate())return;await delay(20)}throw Error('Compact UI state did not settle')};
 const read=()=>js(`(()=>{const rect=id=>{const e=document.getElementById(id),r=e.getBoundingClientRect();return{x:r.x,y:r.y,width:r.width,height:r.height,scrollWidth:e.scrollWidth,clientWidth:e.clientWidth}};return{rail:rect('edge-pill'),card:rect('popout-card'),panel:document.body.dataset.panel,font:getComputedStyle(document.querySelector('#panel-player h1')).fontSize,padding:getComputedStyle(document.getElementById('popout-card')).padding,viewport:{width:innerWidth,height:innerHeight},ring:getComputedStyle(document.querySelector('.ring-wrap')).width}})()`);
 const saved={anchor:{...widget.anchor},edge:widget.edge,size:{...widget.size}};
 try{
  for(const edge of ['left','right','top','bottom',null]){
   mainWindow.webContents.sendInputEvent({type:'mouseMove',x:1,y:1});await js("document.getElementById('card-close').click()");
   const a=widget.area();widget.edge=edge;widget.anchor={x:a.x+100,y:a.y+100};widget.layout();
   await wait(async()=>{const s=await read();return s.panel==='closed'&&s.ring==='36px'});
   const base=await read(),horizontal=edge==='top'||edge==='bottom';
   check((edge||'free')+' 保留原54px细胶囊及36px圆环',Math.abs((horizontal?base.rail.height:base.rail.width)-54)<.1&&Math.abs((horizontal?base.rail.width:base.rail.height)-307)<1.5);
   for(const panel of ['player','volume','chat','visual','queue','settings']){
    await js(`document.querySelector('.pill-item[data-panel=${panel}]').click()`);
    await wait(async()=>{const s=await read();return s.panel===panel});await delay(280);
    const m=await read();measurements.push({edge:edge||'free',panel,...m});
    if(['player','settings'].includes(panel))fs.writeFileSync(path.join(path.dirname(out),'compact-'+(edge||'free')+'-'+panel+'.png'),(await mainWindow.webContents.capturePage()).toPNG());
    check((edge||'free')+' '+panel+'卡片不超过320px宽',m.card.width<=320.5);
    check((edge||'free')+' '+panel+'卡片不超过576px高且无横向溢出',m.card.height<=576.5&&m.card.scrollWidth<=m.card.clientWidth+1);
    check((edge||'free')+' '+panel+'展开不放大入口',Math.abs(m.rail.width-base.rail.width)<.1&&Math.abs(m.rail.height-base.rail.height)<.1);
    check((edge||'free')+' '+panel+'紧凑文字与边距不随透明窗口放大',m.font==='18px'&&m.padding==='12px');
   }
   // A larger native drawing surface must not change the visual layout.
   const before=await read();widget.size={width:650,height:900};widget.layout();await delay(100);const after=await read();
   check((edge||'free')+' 扩大透明绘制区域不放大卡片',Math.abs(after.card.width-before.card.width)<1&&Math.abs(after.card.height-before.card.height)<1&&after.font===before.font);
   widget.size={...saved.size};await js("document.getElementById('card-close').click()");
  }
  // Freeze only the normal plugin size; true desktop fullscreen remains available.
  await js("document.querySelector('.pill-item[data-panel=visual]').click()");await wait(()=>widget.panel==='visual');
  widget.setImmersive(true);await wait(async()=>await js("document.body.classList.contains('immersive')"));await delay(300);
  const full=await read();check('沉浸模式仍使用真正桌面全屏，不受小卡片限制',full.card.width>900&&full.card.height>600);
  widget.setImmersive(false);
  fs.writeFileSync(out,JSON.stringify({ok:true,checks,measurements},null,2));
 }catch(error){fs.writeFileSync(out,JSON.stringify({ok:false,error:String(error.stack||error),checks,measurements},null,2));throw error}
 finally{if(!mainWindow.isDestroyed()){await js("document.getElementById('card-close').click()");widget.setImmersive(false);widget.edge=saved.edge;widget.anchor=saved.anchor;widget.size=saved.size;widget.layout()}}
};
