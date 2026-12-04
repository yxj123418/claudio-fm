const fs=require('node:fs'),path=require('node:path');
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
exports.testPanelHover=async function({mainWindow,widget,check,out}){
 const js=code=>mainWindow.webContents.executeJavaScript(code,true),move=p=>mainWindow.webContents.sendInputEvent({type:'mouseMove',...p});
 const saved={anchor:{...widget.anchor},edge:widget.edge,panel:widget.panel};
 const until=async(predicate,label)=>{for(let i=0;i<90;i++){if(await predicate())return;await delay(30)}throw Error('悬停测试超时: '+label)};
 const point=name=>js("(()=>{const r=document.querySelector('.pill-item[data-panel="+name+"] .ring-wrap').getBoundingClientRect();return {x:Math.round(r.left+r.width/2),y:Math.round(r.top+r.height/2)}})()");
 const hover=async name=>{try{await until(async()=>{move(await point(name));return await js("document.body.dataset.panel==='"+name+"'")},name);await delay(110)}catch(error){fs.writeFileSync(path.join(path.dirname(out),'hover-debug.json'),JSON.stringify(await js("({hidden:document.hidden,dataset:{...document.body.dataset},rootInert:document.getElementById('edge-pill').inert})"),null,2));throw error}};
 const leave=async()=>{move({x:1,y:1});await until(async()=>widget.panel===null&&await js("document.body.dataset.panel==='closed'&&!document.getElementById('popout-card').classList.contains('open')"),'移出收起')};
 const capture=async name=>fs.writeFileSync(path.join(path.dirname(out),name),(await mainWindow.webContents.capturePage()).toPNG());
 try{
  for(const edge of ['left','right','top','bottom']){
   await js("document.getElementById('card-close').click()");move({x:1,y:1});await until(()=>!widget.entryBurst,'粒子边距归还');
   const a=widget.area(),cursor=widget.screen.getCursorScreenPoint(),horizontal=edge==='top'||edge==='bottom';
   widget.edge=edge;widget.anchor={x:cursor.x<a.x+a.width/2?a.x+a.width-550:a.x+100,y:cursor.y<a.y+a.height/2?a.y+a.height-500:a.y+100};
   if(edge==='left')widget.anchor.x=a.x;if(edge==='right')widget.anchor.x=a.x+a.width-76;if(edge==='top')widget.anchor.y=a.y;if(edge==='bottom')widget.anchor.y=a.y+a.height-76;
   widget.hover=false;widget.layout();await until(()=>js("document.body.dataset.edge==='"+edge+"'"),'方向同步');await delay(200);
   for(const name of ['player','volume','chat','visual','queue','settings']){
    await hover(name);
    check(edge+'侧悬停'+name+'入口无需点击即打开对应面板',widget.panel===name&&await js("document.querySelectorAll('.card-panel.active:not([hidden])').length===1&&document.getElementById('panel-"+name+"').classList.contains('active')&&document.querySelector('.pill-item[data-panel="+name+"]').getAttribute('aria-expanded')==='true'"));
   }
   await hover('chat');
   const gap=await js("(()=>{const r=document.getElementById('edge-pill').getBoundingClientRect(),c=document.getElementById('popout-card').getBoundingClientRect();if(r.right<=c.left)return{x:(r.right+c.left)/2,y:(Math.max(r.top,c.top)+Math.min(r.bottom,c.bottom))/2};if(c.right<=r.left)return{x:(c.right+r.left)/2,y:(Math.max(r.top,c.top)+Math.min(r.bottom,c.bottom))/2};if(r.bottom<=c.top)return{x:(Math.max(r.left,c.left)+Math.min(r.right,c.right))/2,y:(r.bottom+c.top)/2};return{x:(Math.max(r.left,c.left)+Math.min(r.right,c.right))/2,y:(c.bottom+r.top)/2}})()");
   move({x:Math.round(gap.x),y:Math.round(gap.y)});await delay(250);
   check(edge+'侧跨越入口与面板间隙不闪退',widget.panel==='chat');
   const inside=await js("(()=>{const r=document.getElementById('popout-card').getBoundingClientRect();return{x:Math.round(r.left+r.width/2),y:Math.round(r.top+60)}})()");move(inside);await delay(250);
   check(edge+'侧鼠标进入面板后保持展开',widget.panel==='chat');
   await capture('hover-panel-'+edge+'.png');await leave();check(edge+'侧移出整个交互区自动收起',widget.panel===null);
   // Editing is a persistent user intent, unlike briefly hovering a panel.
   await hover('chat');mainWindow.focus();mainWindow.webContents.focus();
   const inputPoint=await js("(()=>{const r=document.getElementById('chat-input').getBoundingClientRect();return{x:Math.round(r.left+r.width/2),y:Math.round(r.top+r.height/2)}})()");
   move(inputPoint);mainWindow.webContents.sendInputEvent({type:'mouseDown',button:'left',clickCount:1,...inputPoint});mainWindow.webContents.sendInputEvent({type:'mouseUp',button:'left',clickCount:1,...inputPoint});
   await until(()=>js("document.activeElement.id==='chat-input'"),'输入框获得焦点');
   move({x:1,y:1});await delay(400);
   check(edge+'侧点击聊天输入框后移出窗口不收起',widget.panel==='chat'&&await js("document.body.dataset.panel==='chat'&&document.getElementById('popout-card').classList.contains('open')"));
   mainWindow.blur();await delay(400);
   check(edge+'侧聊天失去窗口焦点仍保持展开',widget.panel==='chat');
   mainWindow.focus();mainWindow.webContents.focus();
   for(const name of ['player','volume','visual','queue','settings']){move(await point(name));await delay(200);check(edge+'侧输入后悬停'+name+'不切走聊天',widget.panel==='chat'&&await js("document.body.dataset.panel==='chat'"))}
   await capture('pinned-chat-'+edge+'.png');
   await js("document.querySelector('.pill-item[data-panel=volume]').click()");await until(()=>widget.panel==='volume','主动切换锁定聊天');
   check(edge+'侧点击其他入口仍可主动切换',widget.panel==='volume');
   await hover('chat');await js("document.getElementById('chat-input').focus()");move({x:1,y:1});await delay(250);
   check(edge+'侧重新编辑再次保持展开',widget.panel==='chat');
   await js("document.getElementById('card-close').click()");await until(()=>widget.panel===null,'主动关闭锁定聊天');
   await hover('volume');await leave();check(edge+'侧主动关闭后恢复普通悬停收起',widget.panel===null);

  }
  await hover('volume');await js("document.querySelector('.pill-item[data-panel=volume]').click()");await delay(100);check('悬停展开后再次点击同一入口不会错误关闭',widget.panel==='volume');
  // Focus alone must not open a card; Enter remains an equivalent accessible entry.
  await leave();mainWindow.focus();mainWindow.webContents.focus();await delay(150);await js("document.querySelector('.pill-item[data-panel=chat]').focus()");await delay(150);check('仅键盘聚焦不误触悬停面板',widget.panel===null);
  mainWindow.webContents.sendInputEvent({type:'keyDown',keyCode:'Enter'});mainWindow.webContents.sendInputEvent({type:'char',keyCode:'\r'});mainWindow.webContents.sendInputEvent({type:'keyUp',keyCode:'Enter'});try{await until(()=>widget.panel==='chat','键盘打开')}catch(error){fs.writeFileSync(path.join(path.dirname(out),'key-debug.json'),JSON.stringify(await js("({focus:document.activeElement.outerHTML,body:{...document.body.dataset}})"),null,2));throw error};check('Enter仍可打开对应面板',widget.panel==='chat');
  await js("document.getElementById('chat-input').focus()");move({x:1,y:1});await delay(250);check('键盘进入输入框后同样锁定聊天',widget.panel==='chat');
  mainWindow.webContents.sendInputEvent({type:'keyDown',keyCode:'Escape'});mainWindow.webContents.sendInputEvent({type:'keyUp',keyCode:'Escape'});await until(()=>widget.panel===null,'Esc关闭');check('Esc仍可关闭面板',widget.panel===null);
 }finally{
  await js("document.getElementById('card-close').click()");move({x:1,y:1});await until(()=>!widget.entryBurst,'恢复前归还边距');widget.anchor=saved.anchor;widget.edge=saved.edge;widget.hover=false;widget.layout();widget.save();await delay(150);
 }
};
exports.runSmoke=async context=>{
 const checks=[],out=process.env.CLAUDIO_DESKTOP_REPORT;try{const check=(name,on)=>{if(!on)throw Error(name);checks.push(name)};await exports.testPanelHover({...context,out,check});
 const js=code=>context.mainWindow.webContents.executeJavaScript(code,true);
 const polish=require('./ui-polish-smoke.cjs').createChecks({...context,out,check,js});
 await js("document.querySelector('.pill-item[data-panel=player]').click()");
 for(const [width,height]of [[360,600],[520,900]]){await polish.resizePanel(width,height);await polish.layout(width+'×'+height)}
 // Use only isolated fixture credentials/data; no real user account or API calls.
 const config=await fetch(context.origin+'/api/config',{method:'POST',headers:{'X-Claudio-Token':context.token,'Content-Type':'application/json'},body:JSON.stringify({deepseek:{channel:'custom',apiBase:process.env.CLAUDIO_TEST_SERVICES+'/v1',model:'fixture',apiKey:'fixture'}})});
 check('聊天发送验证使用隔离的本地模型',config.ok);
 await js("document.querySelector('.pill-item[data-panel=chat]').click();document.getElementById('chat-input').focus()");
 context.mainWindow.focus();context.mainWindow.webContents.focus();await context.mainWindow.webContents.insertText('输入后保持展开测试');
 check('输入完成后才发送回车，避免测试注入文本与按键竞态',await js("document.getElementById('chat-input').value==='输入后保持展开测试'"));
 context.mainWindow.webContents.sendInputEvent({type:'keyDown',keyCode:'Enter'});context.mainWindow.webContents.sendInputEvent({type:'char',keyCode:'\r'});context.mainWindow.webContents.sendInputEvent({type:'keyUp',keyCode:'Enter'});
 context.mainWindow.webContents.sendInputEvent({type:'mouseMove',x:1,y:1});
 let replied=false;for(let i=0;i<100;i++){if(await js("!document.querySelector('#chat-form [type=submit]').disabled&&document.getElementById('chat-log').textContent.includes('语音链路已经接通。')")){replied=true;break}await delay(50)}
 check('输入框回车真实发送并收到模型回复',replied);await delay(350);
 check('发送后清空输入框不会解除锁定',await js("document.getElementById('chat-input').value===''")&&context.widget.panel==='chat');
 check('收到回复后鼠标在窗口外仍保持展开',await js("document.body.dataset.panel==='chat'&&document.getElementById('popout-card').classList.contains('open')"));
 fs.writeFileSync(path.join(path.dirname(out),'pinned-chat-after-reply.png'),(await context.mainWindow.webContents.capturePage()).toPNG());
 await js("document.getElementById('card-close').click()");
 fs.writeFileSync(out,JSON.stringify({ok:true,checks},null,2))}catch(error){fs.writeFileSync(out,JSON.stringify({ok:false,error:String(error.stack||error),checks},null,2));throw error}
};
