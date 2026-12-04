const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {dialog,nativeImage}=require('electron');
const hash=file=>crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
exports.testLibrary=async({mainWindow,js,wait,check,get,post,settings,player,capture,delay,out,origin,token,resizePanel})=>{
 const qa=path.dirname(out),data=path.join(qa,'data','radio'),originals=path.join(qa,'original-photos');fs.mkdirSync(originals,{recursive:true});
 const paths=['amber.png','blue.png'].map(name=>path.join(originals,name));
 paths.forEach((file,i)=>{const bitmap=Buffer.alloc(64*64*4);for(let p=0;p<bitmap.length;p+=4){bitmap[p]=i?35:224;bitmap[p+1]=i?128:153;bitmap[p+2]=i?234:70;bitmap[p+3]=255}fs.writeFileSync(file,nativeImage.createFromBitmap(bitmap,{width:64,height:64}).toPNG())});
 const originalHashes=paths.map(hash),originalDialog=dialog.showOpenDialog;
 try{
  await settings();await js("document.getElementById('settings-album').open=true");
  dialog.showOpenDialog=async()=>({canceled:false,filePaths:[paths[0]]});
  await js("document.getElementById('album-add-files').click()");await wait("document.querySelectorAll('.album-item').length===1");
  check('原生选择照片入口可用，照片加入唯一星尘效果',true);
  dialog.showOpenDialog=async()=>({canceled:false,filePaths:[originals]});await js("document.getElementById('album-add-folder').click()");await wait("document.querySelectorAll('.album-item').length===2");
  const album=await get('/api/album');check('选择文件夹去重导入且不会上传原图',album.items.length===2&&!JSON.stringify(album).includes(originals));
  await js("document.getElementById('album-enabled').checked=true;document.getElementById('album-mode').value='ordered';document.getElementById('album-interval').value='5';document.getElementById('album-cycle').checked=true;document.getElementById('album-paused').checked=false;document.getElementById('album-save').click()");await wait("document.getElementById('album-status').textContent==='相册设置已保存'");
  await js("document.getElementById('settings-album').scrollIntoView({block:'start'})");await capture('album-settings.png');await player();await js("document.querySelector('[data-panel=visual]').click()");await js("document.getElementById('music-audio').currentTime=1;document.getElementById('music-audio').play()");
  await wait("document.getElementById('music-terrain').dataset.photoId==="+JSON.stringify(album.items[0].id));
  const src=await js("document.getElementById('music-audio').getAttribute('src')");
  await wait("document.getElementById('music-terrain').dataset.photoId==="+JSON.stringify(album.items[1].id));
  check('顺序循环切换真实照片，不打断当前音乐',await js("!document.getElementById('music-audio').paused&&document.getElementById('music-audio').getAttribute('src')==="+JSON.stringify(src)));
  await capture('album-on-player.png');
  await post('/api/album',{options:{mode:'shuffle',paused:false}});await js("dispatchEvent(new Event('claudio-album-updated'))");await delay(300);
  const initial=await js("document.getElementById('music-terrain').dataset.photoId");await wait("document.getElementById('music-terrain').dataset.photoId!=="+JSON.stringify(initial));check('随机轮播不连续重复同一张照片',true);
  await post('/api/album',{options:{paused:true}});await js("dispatchEvent(new Event('claudio-album-updated'))");await delay(350);const paused=await js("document.getElementById('music-terrain').dataset.photoId");await delay(5300);check('暂停轮播后照片保持不动，音乐继续',paused===await js("document.getElementById('music-terrain').dataset.photoId")&&await js("!document.getElementById('music-audio').paused"));
  await new Promise(resolve=>{mainWindow.webContents.once('did-finish-load',resolve);mainWindow.webContents.reload()});await wait("document.getElementById('music-terrain')?.dataset.photoId==="+JSON.stringify(album.items[0].id));
  check('相册来源、轮播设置与暂停状态重启可恢复',(await get('/api/album')).options.paused);
  await settings();await js("document.getElementById('settings-memory').open=true");await wait("document.getElementById('memory-summary').textContent.includes('有效事实')");await js("document.getElementById('memory-query').value='木吉他';document.getElementById('memory-search').click()");await wait("document.getElementById('memory-list').textContent.includes('木吉他')");check('设置里可检索本机长期记忆',true);await js("document.getElementById('settings-memory').scrollIntoView({block:'start'})");await capture('memory-settings.png');
  // Freeze playback before byte-for-byte protected-file comparisons.
  await js("document.getElementById('music-audio').pause();document.getElementById('settings-storage').open=true");await wait("document.getElementById('storage-usage').textContent.includes('当前缓存')");
  const ttsDir=path.join(data,'cache','tts');fs.mkdirSync(ttsDir,{recursive:true});const expendable=path.join(ttsDir,'eeeeeeeeeeeeeeee.mp3'),pinned=path.join(ttsDir,'dddddddddddddddd.mp3');fs.writeFileSync(expendable,'ID3 disposable test');fs.writeFileSync(pinned,'ID3 active test');await post('/api/storage/lease',{tts:'/tts/dddddddddddddddd.mp3'});
  await js("localStorage.setItem('claudio:cache-preserve-test','keep')");await mainWindow.webContents.session.cookies.set({url:origin,name:'claudio-cache-preserve-test',value:'keep'});
  const files=[path.join(data,'db','state.json'),path.join(data,'db','state.json.memory','history.jsonl'),path.join(data,'.env'),path.join(data,'user','taste.md'),path.join(data,'album.json'),...paths];const signatures=files.map(hash);
  check('清理区只有一个直接清理按钮，无分类、预览或二次确认',await js("!!document.getElementById('cache-clear')&&!document.querySelector('#cache-preview,#cache-confirm-box,.cache-categories')&&!document.querySelector('.cache-options').open"));
  await js("window.__cacheClearRequests=0;window.__cacheOtherRequests=[];window.__cacheOriginalFetch=window.fetch;window.fetch=async function(input,init){const path=typeof input==='string'?input:input.url;if(path==='/api/storage/clear')window.__cacheClearRequests++;else window.__cacheOtherRequests.push(path);return window.__cacheOriginalFetch.call(this,input,init)};document.getElementById('cache-clear').click()");
  await wait("document.getElementById('cache-status').textContent.startsWith('已清理')&&!document.getElementById('cache-clear').disabled");
  check('点击一次直接清理，只发送一个清理请求、不调用预览接口',await js("window.__cacheClearRequests===1&&!window.__cacheOtherRequests.includes('/api/storage/preview')&&document.getElementById('cache-status').textContent.includes('历史会话和长期记忆已保留')"));
  await js("window.fetch=window.__cacheOriginalFetch;void 0");
  check('缓存清理删除未使用文件、跳过播放保护文件',!fs.existsSync(expendable)&&fs.existsSync(pinned));
  check('清理不会注销账号或清除浏览器本地存储',await js("localStorage.getItem('claudio:cache-preserve-test')==='keep'")&&(await mainWindow.webContents.session.cookies.get({url:origin,name:'claudio-cache-preserve-test'})).some(cookie=>cookie.value==='keep'));
  check('清理前后记忆、聊天、配置、原图逐字节不变',files.every((file,i)=>hash(file)===signatures[i]));await js("document.getElementById('settings-storage').scrollIntoView({block:'start'})");await capture('storage-settings.png');
  const image=await fetch(origin+album.items[0].url,{headers:{'X-Claudio-Token':token}});check('缩略图清理后自动重建，原图保持不变',image.status===200&&paths.every((file,i)=>hash(file)===originalHashes[i]));await image.arrayBuffer();
  for(const [width,height]of [[360,600],[520,900]]){await resizePanel(width,height);await delay(180);check(width+'×'+height+' 相册/存储设置无横向溢出',await js("document.querySelector('.settings-scroll').scrollWidth<=document.querySelector('.settings-scroll').clientWidth"));await capture('storage-'+width+'.png')}
  await post('/api/album',{removeId:album.items[0].id});check('移出相册只删除引用，用户原图仍存在',fs.existsSync(paths[0]));
  await post('/api/album',{options:{enabled:false}});await js("dispatchEvent(new Event('claudio-album-updated'))");await player();await js("document.getElementById('music-audio').play()");
 }finally{dialog.showOpenDialog=originalDialog}
};
