const fs=require('node:fs');
const path=require('node:path');
const {pathToFileURL}=require('node:url');
exports.testLoggedInMusic=async function({mainWindow,js,wait,check,get,post,player,capture}) {
  const envPath=process.env.CLAUDIO_TEST_LOGGED_IN_NCM_ENV;
  if(!envPath)return;
  const row=fs.readFileSync(envPath,'utf8').split(/\r?\n/).find(line=>line.startsWith('NCM_COOKIE='));
  const cookie=(row||'').slice('NCM_COOKIE='.length).trim().replace(/^['"]|['"]$/g,'');
  if(!cookie)throw new Error('实测需要已保存的网易云登录，未读取任何其他服务密钥');
  const {app}=require('electron');
  const {config}=await import(pathToFileURL(path.join(app.getAppPath(),'server/config.js')).href);
  const saved={cookie:config.ncm.cookie,provider:config.music.provider,fishKey:config.fish.apiKey};
  try {
    // Memory only: never copy the user's .env or persist their session in test data.
    config.ncm.cookie=cookie;config.music.provider='netease';config.fish.apiKey='';
    check('桌面实测读取已保存的网易云登录（仅内存，不复制用户配置）',(await get('/api/config')).config.ncm.hasCookie);
    if(await js("document.getElementById('panel-settings').classList.contains('active')"))await player();
    const result=await post('/api/chat',{message:'播放处处吻 杨千嬅'});
    const track=result.nowPlaying||result.speech?.pendingTrack;
    check('真实已登录账号成功检索截图中的处处吻与杨千嬅',track?.source==='ncm'&&track.title==='处处吻'&&track.artist.includes('杨千嬅'));
    await wait("document.getElementById('track-title').textContent.includes('处处吻') && document.getElementById('music-audio').currentTime>1 && !document.getElementById('music-audio').paused && !document.getElementById('music-audio').error");
    check('处处吻在桌面解码并推进播放时间，非30秒试听',await js("document.getElementById('music-audio').duration>120 && document.getElementById('music-audio').readyState>=3"));
    await capture('live-logged-in-netease.png');
    const route=await js("document.getElementById('music-audio').getAttribute('src')");
    let blockMedia=true;const requests=[];
    // Cache-bust only the test request; otherwise Chromium can reuse decoded media
    // without issuing a request, so no simulated network failure could occur.
    const testRoute=route+'?qaRetry='+Date.now();
    const streamUrl=new URL(testRoute,await js('location.href')).href;
    mainWindow.webContents.session.webRequest.onBeforeRequest({urls:['<all_urls>']},(details,callback)=>{if(details.url.startsWith(new URL(streamUrl).origin))requests.push({type:details.resourceType,path:new URL(details.url).pathname,matched:details.url===streamUrl});callback({cancel:blockMedia&&details.resourceType==='media'&&details.url===streamUrl})});
    try {
      await js("(()=>{const a=document.getElementById('music-audio');a.pause();a.src="+JSON.stringify(testRoute)+";a.load();a.play().catch(()=>{})})()");
      await wait("!!document.getElementById('music-audio').error");
      await wait("document.getElementById('track-status').textContent.includes('点击播放重试')");
      check('真实媒体请求失败后显示可重试原因，而非误报未登录',true);
      blockMedia=false;
      await js("document.getElementById('btn-play').click()");
      await wait("!document.getElementById('music-audio').error && !document.getElementById('music-audio').paused && document.getElementById('music-audio').currentTime>.5");
      check('点击播放可从真实媒体错误恢复，仍播放原歌曲',await js("document.getElementById('track-title').textContent.includes('处处吻')"));
      await capture('live-playback-recovered.png');
    } catch(error) {throw new Error(error.message+'; request trace='+JSON.stringify(requests.slice(-20)),{cause:error});}
    finally {mainWindow.webContents.session.webRequest.onBeforeRequest(null);}
  } finally {config.ncm.cookie=saved.cookie;config.music.provider=saved.provider;config.fish.apiKey=saved.fishKey;}
};
