const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {pathToFileURL}=require('node:url');
const delay=ms=>new Promise(r=>setTimeout(r,ms));
exports.runSmoke=async({app,mainWindow,widget,origin,token})=>{
 const out=process.env.CLAUDIO_DESKTOP_REPORT,checks=[],images=[];
 const js=code=>mainWindow.webContents.executeJavaScript(code,true);
 const check=(name,condition)=>{assert.ok(condition,name);checks.push(name);console.log('PASS '+name)};
 const wait=async(code)=>{for(let i=0;i<200;i++){if(await js(code))return;await delay(40)}throw Error('Timeout: '+code)};
 const post=async(route,body={})=>{const response=await fetch(origin+route,{method:'POST',headers:{'X-Claudio-Token':token,'Content-Type':'application/json'},body:JSON.stringify(body)});return {status:response.status,...await response.json()}};
 const mod=file=>import(pathToFileURL(path.join(app.getAppPath(),'server',file)).href);
 const {state}=await mod('state.js'),{streamHub}=await mod('ws.js'),{activateTrack}=await mod('router.js'),{ncmClient}=await mod('ncm-service.js');
 const nativeRequest=ncmClient.request,nativeFetch=globalThis.fetch;
 const track=(id,title,artist='Queue Artist '+id)=>({id:'ncm:'+id,title,artist,source:'ncm',url:'/api/music/stream/ncm/'+id,durationSec:90,radioAuto:false});
 const tracks=[track(930101,'Carol of the Bells (Egzod Version)','Lindsey Stirling / Egzod'),track(930102,'Hell Nah','Mez / J. Cole / Anderson .Paak'),track(930103,'Innerbloom XI','RÜFÜS DU SOL / Hans Zimmer'),track(930104,"Don’t",'Pimmie'),track(930105,'A PLACE TO GO — A deliberately long recording title to verify compact wrapping','The Kid LAROI')];
 const setQueue=()=>{state.setQueue(tracks.map(t=>({...t})),{refillBlocked:false});streamHub.broadcast('queue_updated',state.getQueueSnapshot())};
 const order=()=>state.getQueue().map(t=>t.id);
 const domOrder=()=>js("[...document.querySelectorAll('#queue-drawer .queue-item')].map(e=>e.dataset.trackId)");
 const click=async selector=>{
  await wait("!!document.querySelector("+JSON.stringify(selector)+")&&!document.querySelector("+JSON.stringify(selector)+").disabled");
  const point=await js('(()=>{const e=document.querySelector('+JSON.stringify(selector)+');if(!e)throw Error("missing click target");e.scrollIntoView({block:"nearest"});const r=e.getBoundingClientRect();return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}})()');
  mainWindow.webContents.sendInputEvent({type:'mouseMove',...point});mainWindow.webContents.sendInputEvent({type:'mouseDown',button:'left',clickCount:1,...point});mainWindow.webContents.sendInputEvent({type:'mouseUp',button:'left',clickCount:1,...point});await delay(60);
 };
 const openQueue=async()=>{await js("document.querySelector('.pill-item[data-panel=queue]').click()");await wait("document.getElementById('popout-card').classList.contains('open')&&document.body.dataset.panel==='queue'");};
 const capture=async name=>{
  if(process.env.CLAUDIO_TEST_HIDDEN==='1')return;
  const rect=await js("(()=>{const r=document.getElementById('popout-card').getBoundingClientRect();return {x:Math.max(0,Math.floor(r.x)),y:Math.max(0,Math.floor(r.y)),width:Math.ceil(r.width),height:Math.ceil(r.height)}})()");
  let image;
  for(let i=0;i<80;i++){image=await mainWindow.webContents.capturePage(rect,{stayHidden:true,stayAwake:true});const pixels=image.toBitmap();let visible=0;for(let j=0;j<pixels.length;j+=4)if(pixels[j]||pixels[j+1]||pixels[j+2])visible++;if(visible>500)break;await delay(40);}
  const file=path.join(path.dirname(out),name);fs.writeFileSync(file,image.toPNG());images.push(file);
 };
 try{
  if(process.env.CLAUDIO_EXPECTED_ASAR_SHA256){const sha=require('node:crypto').createHash('sha256').update(require('original-fs').readFileSync(app.getAppPath())).digest('hex');check('实际便携EXE归档哈希匹配',sha===process.env.CLAUDIO_EXPECTED_ASAR_SHA256)}
  ncmClient.request=async(name)=>name==='song_url_v1'?{data:[{url:'https://m1.music.126.net/queue-fixture.wav',code:200}]}:{};
  globalThis.fetch=(url,init)=>String(url).includes('m1.music.126.net/queue-fixture.wav')?nativeFetch(process.env.CLAUDIO_TEST_SERVICES+'/music-fixture.wav',init):nativeFetch(url,init);
  await post('/api/config',{deepseek:{channel:'custom',apiBase:process.env.CLAUDIO_TEST_SERVICES+'/v1',model:'fixture',apiKey:'fixture'}});
  await post('/api/prefs',{quietRadio:true,autoDj:false});
  await wait("!!document.getElementById('queue-clear')");await js("document.getElementById('music-audio').muted=true");
  await activateTrack(track(930100,'Current audio must keep playing'));setQueue();
  await wait("document.querySelectorAll('#queue-drawer .queue-item').length===5");await wait("!document.getElementById('music-audio').paused");await openQueue();
  check('队列五首均由服务端真实状态渲染',JSON.stringify(await domOrder())===JSON.stringify(order()));
  check('排序和清空按钮可用',await js("!document.getElementById('queue-clear').disabled&&!document.getElementById('queue-sort').disabled"));
  check('首尾边界按钮禁用，移除按钮仍可用',await js("document.querySelector('#queue-drawer .queue-item:first-child [data-action=up]').disabled&&document.querySelector('#queue-drawer .queue-item:last-child [data-action=down]').disabled&&!document.querySelector('#queue-drawer [data-action=remove]').disabled"));
  const current=state.getNowPlaying(),audioBefore=await js("({src:document.getElementById('music-audio').currentSrc,time:document.getElementById('music-audio').currentTime})");
  await capture('queue-controls-panel.png');
  const layout=await js("(()=>{const panel=document.getElementById('popout-card').getBoundingClientRect();return [...document.querySelectorAll('#panel-queue button:not([disabled]),#queue-sort')].filter(e=>e.offsetParent).every(e=>{const r=e.getBoundingClientRect();return r.left>=panel.left&&r.right<=panel.right+1})})()");check('紧凑宽度下操作按钮不横向溢出',layout);
  await click('#queue-drawer .queue-item:nth-child(3) [data-action=up]');await wait("document.querySelector('#queue-drawer .queue-item:nth-child(2)').dataset.trackId==='ncm:930103'");check('鼠标上移同步真实后端',order()[1]==='ncm:930103');
  await click('#queue-drawer .queue-item:nth-child(2) [data-action=down]');await wait("document.querySelector('#queue-drawer .queue-item:nth-child(3)').dataset.trackId==='ncm:930103'");check('鼠标下移同步真实后端',order()[2]==='ncm:930103');
  await wait("!document.getElementById('queue-sort').disabled");
  await js("(()=>{const sort=document.getElementById('queue-sort');sort.value='title';sort.dispatchEvent(new Event('change',{bubbles:true}))})()");await wait("document.querySelector('#queue-drawer .queue-item').dataset.trackId==='ncm:930105'");check('歌名排序生效且不丢曲目',order().length===5&&order()[0]==='ncm:930105');
  await click('#queue-drawer .queue-item:nth-child(2) [data-action=remove]');await wait("document.querySelectorAll('#queue-drawer .queue-item').length===4");check('单曲移除同步计数',state.getQueue().length===4&&await js("document.getElementById('queue-count').textContent==='4 首'"));
  const beforeConflict=order();state.setQueue([...state.getQueue()].reverse());
  await click('#queue-drawer .queue-item [data-action=remove]');await wait("document.getElementById('queue-status').textContent.includes('队列已变化')");check('过期操作显示冲突并刷新，不错删其他歌',state.getQueue().length===4&&JSON.stringify(await domOrder())===JSON.stringify([...beforeConflict].reverse()));
  await js("window.__queueFetch=window.fetch;window.fetch=(url,init)=>url==='/api/queue'&&init?.method==='POST'?Promise.reject(new Error('QA connection lost')):window.__queueFetch(url,init);void 0");
  await click('#queue-drawer .queue-item [data-action=remove]');await wait("document.getElementById('queue-status').textContent.includes('QA connection lost')");check('网络失败保留队列并显示错误',state.getQueue().length===4);await js("window.fetch=window.__queueFetch;delete window.__queueFetch");
  await click('#queue-clear');await wait("!document.getElementById('queue-clear-confirm').hidden");await click('#queue-clear-no');check('取消清空不改变歌曲',state.getQueue().length===4);
  await click('#queue-clear');await wait("!document.getElementById('queue-clear-confirm').hidden");await click('#queue-clear-yes');await wait("document.querySelectorAll('#queue-drawer .queue-item').length===0");
  check('确认清空仅清理待播',state.getQueue().length===0&&state.getNowPlaying().id===current.id&&state.getPlaybackRevision()===current.playbackRevision);
  check('清空/移除/排序期间当前音频始终继续',await js('(()=>{const a=document.getElementById("music-audio");return !a.paused&&a.currentSrc==='+JSON.stringify(audioBefore.src)+'&&a.currentTime>='+audioBefore.time+'})()'));
  check('空队列时禁用清空与排序',await js("document.getElementById('queue-clear').disabled&&document.getElementById('queue-sort').disabled"));
  check('空队列说明明确告知补歌暂停',await js("document.querySelector('#queue-drawer').textContent.includes('再次点歌')"));
  const refill=await post('/api/radio/next-batch');check('清空后后台补歌不恢复旧队列',refill.added===0&&state.getQueue().length===0);
  await capture('queue-controls-empty.png');
  setQueue();await wait("document.querySelectorAll('#queue-drawer .queue-item').length===5");
  const chat=async text=>{await js("document.querySelector('.pill-item[data-panel=chat]').click();document.getElementById('chat-input').value="+JSON.stringify(text)+";document.getElementById('chat-form').requestSubmit()");};
  await chat('把队列第3首移到第1首');await wait("document.getElementById('chat-log').textContent.includes('移到待播第1首')");check('聊天Agent实际调用移动工具',order()[0]==='ncm:930103');
  await wait("!document.querySelector('#chat-form [type=submit]').disabled");await chat('删除队列第2首');await wait("document.getElementById('chat-log').textContent.includes('移除《Carol')");check('聊天Agent实际移除单曲',state.getQueue().length===4&&!order().includes('ncm:930101'));
  await wait("!document.querySelector('#chat-form [type=submit]').disabled");await chat('队列按歌手排序');await wait("document.getElementById('chat-log').textContent.includes('按歌手升序')");check('聊天Agent排序结果同步面板',JSON.stringify(await domOrder())===JSON.stringify(order()));
  await wait("!document.querySelector('#chat-form [type=submit]').disabled");await chat('清空播放队列');await wait("document.getElementById('chat-log').textContent.includes('已清空待播队列')");check('聊天Agent清空不切当前曲目',state.getQueue().length===0&&state.getNowPlaying().id===current.id);
  // Isolated DOM proves old HTTP/WS snapshots cannot overwrite an accepted revision.
  const stale=await js("(async()=>{const {createQueuePanel}=await import('/queue-panel.js');const doc=document.implementation.createHTMLDocument('queue-test');for(const id of ['queue-drawer','queue-clear','queue-sort','queue-status','queue-clear-confirm','queue-clear-yes','queue-clear-no','queue-count']){const e=doc.createElement(id.includes('clear')?'button':'div');e.id=id;doc.body.appendChild(e)}const panel=createQueuePanel({root:doc});panel.render([{id:'new',title:'new'}],{queueRevision:12});const accepted=panel.render([{id:'old',title:'old'}],{queueRevision:11});return !accepted&&panel.head==='new'})()");check('迟到快照不能覆盖新队列',stale);
  setQueue();await openQueue();await wait("document.querySelectorAll('#queue-drawer .queue-item').length===5");
  check('新队列到达后清除旧的清空提示',await js("!document.getElementById('queue-status').textContent.includes('已清空')"));
  await capture('queue-controls-final.png');
  await click('#queue-next');await wait("document.getElementById('track-title').textContent==='Carol of the Bells (Egzod Version)'");await wait("!document.getElementById('music-audio').paused&&document.getElementById('music-audio').readyState>=3&&document.getElementById('music-audio').currentTime>0");
  check('整理后的待播仍按新顺序正常接播',state.getNowPlaying().id==='ncm:930101'&&state.getQueue().length===4);
  const raceCurrent=state.getNowPlaying();state.setQueue([],{refillBlocked:false});streamHub.broadcast('queue_updated',state.getQueueSnapshot());
  let reached,release;const ready=new Promise(r=>reached=r),gate=new Promise(r=>release=r);
  ncmClient.request=async name=>{if(name==='cloudsearch'||name==='search'){reached();await gate;return {result:{playlists:[]}};}return name==='song_url_v1'?{data:[{url:'https://m1.music.126.net/queue-fixture.wav',code:200}]}:{};};
  await post('/api/prefs',{autoDj:true});
  const pendingNext=post('/api/next',{expectedTrackId:raceCurrent.id,expectedPlaybackRevision:raceCurrent.playbackRevision});
  await ready;
  try{const cleared=await post('/api/queue',{action:'clear',expectedRevision:state.getQueueRevision()});assert.equal(cleared.ok,true);}finally{release();}
  await pendingNext;await wait("!document.getElementById('music-audio').paused");
  check('补歌中的下一首请求遇到清空，不会停掉当前音频',state.getNowPlaying()?.id===raceCurrent.id&&state.getQueue().length===0);

  fs.writeFileSync(out,JSON.stringify({ok:true,checks,images},null,2));console.log('DESKTOP_QUEUE_CONTROLS_OK '+out);
 }catch(error){fs.writeFileSync(out,JSON.stringify({ok:false,checks,images,error:error.stack,serverTrack:state.getNowPlaying(),audio:await js("(()=>{const a=document.getElementById('music-audio');return {paused:a.paused,src:a.currentSrc,time:a.currentTime,readyState:a.readyState,error:a.error?.message}})()")},null,2));throw error}
 finally{ncmClient.request=nativeRequest;globalThis.fetch=nativeFetch;}
};
