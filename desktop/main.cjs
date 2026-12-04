const {app,BrowserWindow,Menu,Tray,ipcMain,shell,session,screen,dialog,nativeImage,globalShortcut}=require('electron');
const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const {pathToFileURL}=require('node:url');
const {DesktopWidget,floatOptions}=require('./widget.cjs');
const {registerVolumeShortcuts}=require('./volume-shortcuts.cjs');
const APP_ROOT=path.resolve(__dirname,'..');
let volumeShortcuts,mainWindow,tray,server,timer,widget,smokeWatchdog,smokeParentWatch,quitting=false,origin='';
const token=crypto.randomBytes(32).toString('hex');
const smoke=process.env.CLAUDIO_DESKTOP_SMOKE==='1';
// Explicit test-only mode: no diagnostic windows or audio on the user's desktop.
const hiddenSmoke=smoke&&process.env.CLAUDIO_TEST_HIDDEN==='1';
if(hiddenSmoke)for(const method of ['show','showInactive','focus'])BrowserWindow.prototype[method]=function(){};
if(smoke){app.commandLine.appendSwitch('use-fake-device-for-media-stream');app.commandLine.appendSwitch('use-fake-ui-for-media-stream')}
if(smoke&&process.env.CLAUDIO_DESKTOP_DATA)app.setPath('userData',path.resolve(process.env.CLAUDIO_DESKTOP_DATA));
app.setAppUserModelId('com.claudio.radio');
app.commandLine.appendSwitch('autoplay-policy','no-user-gesture-required');
if(!app.requestSingleInstanceLock()){app.quit()}else{
app.on('second-instance',()=>showWindow());
app.whenReady().then(start).catch(error=>{if(smoke){failSmoke(error);return}dialog.showErrorBox('Claudio 启动失败',error.message);quitting=true;app.quit()});
}
function failSmoke(error){
  console.error(error);
  const report=process.env.CLAUDIO_DESKTOP_REPORT;
  if(report){try{if(!fs.existsSync(report))fs.writeFileSync(report,JSON.stringify({ok:false,error:String(error.stack||error)}))}catch{}}
  app.quit();
}
function watchSmoke(){
  if(!smoke)return;
  const timeout=Math.max(1000,Math.min(300000,Number(process.env.CLAUDIO_SMOKE_TIMEOUT_MS)||180000));
  smokeWatchdog=setTimeout(()=>failSmoke(new Error('桌面测试超时，已正常退出测试实例')),timeout);
  const parent=Number(process.env.CLAUDIO_TEST_PARENT_PID);
  if(Number.isSafeInteger(parent)&&parent>0)smokeParentWatch=setInterval(()=>{try{process.kill(parent,0)}catch(error){if(error.code==='ESRCH')failSmoke(new Error('测试父进程已退出'))}},2000);
}
function showWindow(){if(!mainWindow||mainWindow.isDestroyed())return;widget?.show()}
function hideWindow(){widget?.hide()}
function safeExternal(raw){try{const u=new URL(raw);const allowed=['github.com','platform.deepseek.com','api-docs.deepseek.com','deepseek.com','fish.audio','docs.fish.audio','openweathermap.org','open.feishu.cn','audius.co'];if(u.protocol==='https:'&&allowed.some(h=>u.hostname===h||u.hostname.endsWith('.'+h)))shell.openExternal(u.href)}catch{}}
function seedData(){
  const data=path.join(app.getPath('userData'),'radio');fs.mkdirSync(data,{recursive:true});
  const seed=app.isPackaged?null:(process.env.CLAUDIO_SEED_DIR||APP_ROOT);
  const copyOnce=(from,to)=>{if(fs.existsSync(from)&&!fs.existsSync(to)){fs.mkdirSync(path.dirname(to),{recursive:true});fs.copyFileSync(from,to)}};
  fs.mkdirSync(path.join(data,'user'),{recursive:true});
  if(seed&&!smoke){
    copyOnce(path.join(seed,'.env'),path.join(data,'.env'));
    copyOnce(path.join(seed,'db','state.json'),path.join(data,'db','state.json'));
    for(const name of ['taste.md','routines.md','mood-rules.md','playlists.json'])copyOnce(path.join(seed,'user',name),path.join(data,'user',name));
  }
  const defaults={'taste.md':'# 音乐品味\n喜欢温暖、舒缓的音乐。\n','routines.md':'# 日常节奏\n按当前时间与心情推荐音乐。\n','mood-rules.md':'# 心情规则\n优先尊重用户明确点歌。\n','playlists.json':'{"collections":[]}'};
  for(const [name,text]of Object.entries(defaults)){const file=path.join(data,'user',name);if(!fs.existsSync(file))fs.writeFileSync(file,text)}
  process.env.CLAUDIO_DATA_DIR=data;process.env.CLAUDIO_ENV_PATH=path.join(data,'.env');
  process.env.STATE_DB_PATH=path.join(data,'db','state.json');process.env.TTS_CACHE_DIR=path.join(data,'cache','tts');
  if(smoke){process.env.CLAUDIO_ASR_MODE='remote';process.env.DEEPSEEK_API_KEY='';process.env.DEEPSEEK_OFFICIAL_API_KEY='';process.env.DEEPSEEK_CUSTOM_API_KEY='';process.env.DEEPSEEK_CHANNEL='official';process.env.DEEPSEEK_OFFICIAL_MODEL='deepseek-flash';process.env.FISH_API_KEY='';process.env.NCM_API_BASE='';process.env.FEISHU_APP_ID='';process.env.FEISHU_APP_SECRET='';process.env.OPENWEATHER_API_KEY='';process.env.UPNP_ENABLED='false'}
  return data;
}
async function start(){
  watchSmoke();
  seedData();
  const {createServer}=await import(pathToFileURL(path.join(APP_ROOT,'server','index.js')).href);
  const {photoDimensions}=await import(pathToFileURL(path.join(APP_ROOT,'server','albums.js')).href);
  const ses=session.fromPartition(smoke?'claudio-smoke':'persist:claudio',{cache:false});
  server=createServer({authToken:token,manageStorage:true,desktop:{
    async pickPhotos(mode){
      const result=await dialog.showOpenDialog(mainWindow,{title:mode==='folder'?'选择相册文件夹':'选择照片',buttonLabel:'加入相册',properties:mode==='folder'?['openDirectory']:['openFile','multiSelections'],filters:[{name:'照片（单张不超过 20MB）',extensions:['jpg','jpeg','png']}]});
      if(result.canceled)return [];
      if(mode==='folder'){const root=result.filePaths[0];return fs.readdirSync(root,{withFileTypes:true}).filter(item=>item.isFile()&&/\.(png|jpe?g)$/i.test(item.name)).slice(0,500).map(item=>path.join(root,item.name))}
      return result.filePaths;
    },
    decodePhoto(bytes){photoDimensions(bytes);const image=nativeImage.createFromBuffer(bytes);if(image.isEmpty())throw new Error('无法解码此图片');const size=image.getSize();if(size.width*size.height>40000000)throw new Error('图片超过 4000 万像素，请先缩小');const ratio=Math.min(1,1024/Math.max(size.width,size.height));return image.resize({width:Math.max(1,Math.round(size.width*ratio)),height:Math.max(1,Math.round(size.height*ratio)),quality:'best'}).toJPEG(86)},
    cacheSize:()=>ses.getCacheSize(),clearCache:()=>ses.clearCache(),
  }});
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve)});
  origin='http://127.0.0.1:'+server.address().port;
  ses.webRequest.onBeforeSendHeaders((details,callback)=>{const headers={...details.requestHeaders};if(details.url.startsWith(origin+'/')||details.url.startsWith(origin.replace('http:','ws:')+'/'))headers['X-Claudio-Token']=token;callback({requestHeaders:headers})});
  ses.setPermissionRequestHandler((wc,permission,callback)=>callback(permission==='media'&&wc===mainWindow?.webContents&&wc.getURL().startsWith(origin+'/')));
  mainWindow=new BrowserWindow(floatOptions({title:'Claudio 悬浮插件',width:76,height:352,icon:path.join(__dirname,'assets','claudio.ico'),
    webPreferences:{preload:path.join(__dirname,'preload.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:true,webSecurity:true,backgroundThrottling:false,session:ses}}));
  if(hiddenSmoke)mainWindow.webContents.setAudioMuted(true);
  widget=new DesktopWidget({mainWindow,BrowserWindow,screen,ipcMain,app,session:ses,origin});
  Menu.setApplicationMenu(null);
  mainWindow.on('close',event=>{if(!quitting){event.preventDefault();hideWindow()}});
  mainWindow.webContents.setWindowOpenHandler(({url})=>{safeExternal(url);return {action:'deny'}});
  mainWindow.webContents.on('will-navigate',(event,url)=>{if(!url.startsWith(origin+'/')){event.preventDefault();safeExternal(url)}});
  const valid=event=>event.sender===mainWindow.webContents&&event.senderFrame?.url.startsWith(origin+'/');
  ipcMain.handle('volume:shortcuts',event=>valid(event)?volumeShortcuts?.bindings||[]:[]);
  ipcMain.on('window:minimize',event=>{if(valid(event))hideWindow()});
  ipcMain.on('window:hide',event=>{if(valid(event))hideWindow()});
  ipcMain.on('player:title',(event,title)=>{if(valid(event)&&typeof title==='string')tray?.setToolTip(('Claudio 电台 · '+title).slice(0,125))});
  tray=new Tray(path.join(__dirname,'assets','claudio.ico'));
  tray.setToolTip('Claudio '+app.getVersion()+' · 个人音乐电台');
  const trayMenu=Menu.buildFromTemplate([
    {label:'显示悬浮插件',click:showWindow},
    {label:'隐藏悬浮插件',click:hideWindow},
    {type:'separator'},
    {label:'播放 / 暂停',click:()=>mainWindow.webContents.send('player:action','play-pause')},
    {label:'音量 +5%',click:()=>volumeShortcuts?.dispatch('volume-up')},
    {label:'音量 −5%',click:()=>volumeShortcuts?.dispatch('volume-down')},
    {label:'静音 / 取消静音',click:()=>volumeShortcuts?.dispatch('volume-mute')},
    {label:'桌面歌词',submenu:[
      {id:'lyrics-show',label:'显示桌面歌词',click:()=>{showWindow();widget.setLyricsVisible(true)}},
      {id:'lyrics-hide',label:'隐藏桌面歌词',click:()=>widget.setLyricsVisible(false)},
      {type:'separator'},
      {id:'lyrics-horizontal',label:'横向显示',click:()=>{widget.setLyricsOrientation('horizontal');showWindow();widget.setLyricsVisible(true)}},
      {id:'lyrics-vertical',label:'竖向显示',click:()=>{widget.setLyricsOrientation('vertical');showWindow();widget.setLyricsVisible(true)}},
    ]},
    {label:'下一首',click:()=>mainWindow.webContents.send('player:action','next')},
    {label:'设置',click:()=>{showWindow();mainWindow.webContents.send('player:action','settings')}},
    {type:'separator'},
    {label:'退出 Claudio',click:()=>app.quit()},
  ]);tray.setContextMenu(trayMenu);
  tray.on('click',showWindow);tray.on('double-click',showWindow);
  volumeShortcuts=registerVolumeShortcuts(globalShortcut,action=>{if(mainWindow&&!mainWindow.isDestroyed())mainWindow.webContents.send('player:action',action)});
  await Promise.all([mainWindow.loadURL(origin+'/'),widget.ready]);showWindow();
  if(smoke){const {runSmoke}=require(process.env.CLAUDIO_DESKTOP_SMOKE_MODULE || './smoke.cjs');await runSmoke({app,mainWindow,tray,trayMenu,server,widget,showWindow,hideWindow,origin,token,volumeShortcuts,localSpeech:(await import(pathToFileURL(path.join(APP_ROOT,'server','asr-local.js')).href)).transcribeLocalSpeech});app.quit()}
  else{const {startScheduler}=await import(pathToFileURL(path.join(APP_ROOT,'server','scheduler.js')).href);timer=startScheduler()}
}
app.on('before-quit',()=>{quitting=true;volumeShortcuts?.destroy();clearTimeout(smokeWatchdog);clearInterval(smokeParentWatch);widget?.destroy();clearInterval(timer);server?.close();server?.closeAllConnections();tray?.destroy()});
app.on('window-all-closed',()=>{});
app.on('activate',showWindow);
