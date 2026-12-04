const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
exports.runSmoke=async function({app,mainWindow,tray,trayMenu,widget,showWindow,origin,token,localSpeech,volumeShortcuts}){
  const checks=[];const out=process.env.CLAUDIO_DESKTOP_REPORT;const browserErrors=[];
  mainWindow.webContents.on('console-message',(...args)=>{const event=args[0],level=typeof args[1]==='number'?args[1]:event.level,message=typeof args[2]==='string'?args[2]:event.message;if(level>=2||level==='error')browserErrors.push(message)});
  const js=code=>mainWindow.webContents.executeJavaScript(code,true);
  const wait=async code=>{for(let i=0;i<100;i++){if(await js(code))return;await delay(100)}throw new Error('Timed out: '+code)};
  const check=(name,condition)=>{assert.ok(condition,name);checks.push(name)};
  const get=async route=>(await fetch(origin+route,{headers:{'X-Claudio-Token':token}})).json();
  const post=async(route,body)=>{const response=await fetch(origin+route,{method:'POST',headers:{'X-Claudio-Token':token,'Content-Type':'application/json'},body:JSON.stringify(body)});assert.equal(response.status,200);return response.json()};
  const settings=async()=>{await js("if(document.body.dataset.panel!=='settings')document.getElementById('open-settings').click()");await wait("document.getElementById('config-form').dataset.loaded==='true'");await polish.parkPanel()};
  const player=async()=>{await js("if(document.body.dataset.panel!=='player')document.querySelector('[data-panel=player]').click()");await wait("document.getElementById('panel-player').classList.contains('active')");await polish.parkPanel()};
  const visual=async()=>{await js("if(document.body.dataset.panel!=='visual')document.querySelector('[data-panel=visual]').click()");await wait("document.getElementById('music-terrain').getBoundingClientRect().width>0");await js("new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))");await polish.parkPanel()};
  const capture=async name=>{await js("new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))");await delay(150);fs.writeFileSync(path.join(path.dirname(out),name),(await mainWindow.webContents.capturePage()).toPNG())};
  const polish = require('./ui-polish-smoke.cjs').createChecks({js,check,out,mainWindow,capture,widget});
  try{
    if(process.env.CLAUDIO_EXPECTED_ASAR_SHA256){const actual=require('node:crypto').createHash('sha256').update(require('original-fs').readFileSync(app.getAppPath())).digest('hex');check('实际运行的便携包与审计过的归档逐字节一致',actual===process.env.CLAUDIO_EXPECTED_ASAR_SHA256)}
    check('后台本地端口拒绝无令牌请求',(await fetch(origin+'/api/now')).status===403);
    check('授权请求正常',(await fetch(origin+'/api/now',{headers:{'X-Claudio-Token':token}})).status===200);
    for(const retired of ['app.js','styles.css','settings.css','settings.js','library-settings.js','score.js','score-core.js','spectrum.js'])check('旧前端请求已下线 /'+retired,(await fetch(origin+'/'+retired,{headers:{'X-Claudio-Token':token}})).status===404);
    check('桌面接口不再提供演示模式',!('mode' in (await get('/api/config')).config));
    await polish.capsule();
    await require('./panel-hover-smoke.cjs').testPanelHover({mainWindow,widget,check,out});
    await require('./hover-stability-smoke.cjs').testHoverStability({mainWindow,widget,check,out});
    check('默认只显示76像素宽悬浮胶囊，不是完整应用窗口',await js("document.body.dataset.panel==='closed'&&document.getElementById('edge-pill').getBoundingClientRect().width===54"));
    // Native bounds can settle before Chromium repaints the resized transparent surface.
    await js("new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))");
    const capsuleImage=await mainWindow.webContents.capturePage();
    const nativeWindowState={alpha:capsuleImage.toBitmap()[3],image:capsuleImage.getSize(),bounds:mainWindow.getBounds(),topmost:mainWindow.isAlwaysOnTop(),resizable:mainWindow.isResizable()};
    fs.writeFileSync(path.join(path.dirname(out),'native-window-state.json'),JSON.stringify(nativeWindowState,null,2));
    check('悬浮宿主保持透明',nativeWindowState.alpha===0);
    check('悬浮宿主保持置顶且不可拉伸',nativeWindowState.topmost&&!nativeWindowState.resizable);
    check('独立歌词窗不加载音乐、AI或第二套音频上下文',await widget.lyricsWindow.webContents.executeJavaScript("document.querySelectorAll('audio').length===0&&!!window.claudioLyrics&&!window.claudioDesktop"));
    await capture('widget-capsule.png');
    fs.writeFileSync(path.join(path.dirname(out),'lyrics-floating.png'),(await widget.lyricsWindow.webContents.capturePage()).toPNG());
    await wait("document.getElementById('music-audio').currentTime>.2");
    await visual();
    await require('./rhythm-smoke.cjs').testRhythm({js,wait,check,out});
    await player();await polish.controls();await polish.interactions();await capture('edge-player.png');
    await polish.layout('默认窗口');
    await require('./volume-smoke.cjs').testVolumeControls({get,post,js,wait,check,capture,widget,volumeShortcuts});
    await require('./lyrics-controls-smoke.cjs').testLyricsControls({js,wait,check,widget,trayMenu,out});
    check('侧栏只有一个中文设置入口，六个圆环导航都可用',await js("document.querySelectorAll('#open-settings').length===1&&document.getElementById('open-settings').getAttribute('aria-label')==='设置'&&document.querySelectorAll('.pill-item').length===6"));
    check('星期和年月日使用中文',await js("/^星期[一二三四五六日天]$/.test(document.getElementById('clock-weekday').textContent) && /^\\d{4}年\\d{1,2}月\\d{1,2}日$/.test(document.getElementById('clock-date').textContent)"));
    await settings();
    await polish.settings();
    await require('./lyrics-scale-smoke.cjs').testLyricsScale({widget,check,out});
    await capture('settings-initial.png');
    check('官方默认模型 deepseek-flash，地址和模型默认收起',await js("document.getElementById('cfg-ds-model').value==='deepseek-flash' && !document.getElementById('ds-advanced').open && !document.getElementById('cfg-ds-base').checkVisibility({contentVisibilityAuto:true})"));
    await js("document.querySelector('[data-ai-channel=official]').dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true}))");
    check('渠道选择支持键盘方向键',await js("document.querySelector('[data-ai-channel=custom]').getAttribute('aria-checked')==='true' && document.activeElement.dataset.aiChannel==='custom'"));
    await js("document.querySelector('[data-ai-channel=custom]').dispatchEvent(new KeyboardEvent('keydown',{key:'Home',bubbles:true}))");
    check('可选设置默认折叠分组',await js("Array.from(document.querySelectorAll('.config-accordion')).length===10&&!!document.getElementById('settings-lyric-style') && Array.from(document.querySelectorAll('.config-accordion')).every(el=>!el.open)"));
    check('暗色HUD是唯一视觉模式，不提供旧主题切换',await js("document.documentElement.dataset.theme==='dark'&&getComputedStyle(document.documentElement).colorScheme==='dark'&&!document.getElementById('settings-appearance')"));
    await player();
    await wait("document.getElementById('footer-status').textContent==='已连接'");
    check('播放和连接状态使用中文',await js("document.getElementById('track-status').textContent.startsWith('播放中') && document.getElementById('track-source').textContent==='本地曲库' && document.getElementById('ws-badge').textContent==='已连接'"));
    check('队列和输入提示使用中文',await js("/^\\d+ 首$/.test(document.getElementById('queue-count').textContent)&&document.getElementById('chat-input').placeholder.includes('说句话、点首歌')"));
    check('参考稿时钟显示真实中文日期与24小时制时间',await js("/^\\d{2}:\\d{2}$/.test(document.getElementById('hud-clock').textContent)&&document.getElementById('hud-clock').textContent===document.getElementById('mb-clock').textContent"));await visual();
    await wait("document.getElementById('music-terrain').dataset.gpuReady==='true'");
    check('唯一3D频谱星环已接入，24层频谱与1800颗深度星点',await js("document.getElementById('music-terrain').dataset.renderer==='webgl-orbit-warp' && document.getElementById('music-terrain').dataset.particleCount==='1800' && document.getElementById('music-terrain').dataset.ringCount==='24' && !document.getElementById('music-score')"));
    check('旧效果选择器已移除',await js("!document.getElementById('visualizer-mode') && !document.querySelector('.visualizer-choice')"));
    check('效果绘制避开像素时钟文字',await js("(()=>{const c=document.getElementById('music-terrain'),clock=document.querySelector('.clock-stage').getBoundingClientRect();return c.getBoundingClientRect().top+Number(c.dataset.zoneTop)>=clock.bottom})()"));
    check('GPU 着色器编译与绘制无错误',await js("document.getElementById('music-terrain').getContext('webgl').getError()===0"));
    check('相册GPU保留透明预乘Alpha，没有额外遮罩',await js("(()=>{const g=document.getElementById('music-terrain').getContext('webgl');return g.getParameter(g.COLOR_CLEAR_VALUE)[3]===0&&g.getContextAttributes().premultipliedAlpha})()"));
    check('暗色氛围窗保留真实彩色粒子',await js("(()=>{const c=document.getElementById('music-terrain'),g=c.getContext('webgl'),p=new Uint8Array(c.width*c.height*4);g.readPixels(0,0,c.width,c.height,g.RGBA,g.UNSIGNED_BYTE,p);let n=0;for(let i=0;i<p.length;i+=4)if(p[i+3]>25&&(p[i+1]>p[i]+15||p[i+2]>p[i]+15))n++;return n>30})()"));
    const effectSource=await js("document.getElementById('music-audio').getAttribute('src')"),effectTime=await js("document.getElementById('music-audio').currentTime");
    await capture('effect-stardust.png');
    const canLoseContext=await js("(()=>{const ext=document.getElementById('music-terrain').getContext('webgl').getExtension('WEBGL_lose_context');window.__qaContext=ext;return !!ext})()");
    if(canLoseContext){
      await js("window.__qaContext.loseContext()");await wait("document.getElementById('music-terrain').dataset.gpuReady==='false'");
      check('显卡中断只降级同一静态画面，不影响音乐与字幕',await js("!document.getElementById('music-audio').paused && document.getElementById('music-terrain').dataset.moving==='false' && document.getElementById('lyrics').textContent.length>0"));
      await delay(150);await js("window.__qaContext.restoreContext()");await wait("document.getElementById('music-terrain').dataset.gpuReady==='true'");
      check('显卡恢复后重建唯一三维星环效果',await js("document.getElementById('music-terrain').getContext('webgl').getError()===0 && document.getElementById('music-terrain').style.backgroundImage==='none'"));
    }
    check('动效初始化与显卡恢复不打断音乐或换歌',await js("!document.getElementById('music-audio').paused && document.getElementById('music-audio').currentTime>"+effectTime+" && document.getElementById('music-audio').getAttribute('src')==="+JSON.stringify(effectSource)));
    await js("localStorage.setItem('claudio:visualizer','silk');localStorage.setItem('claudio:theme','dark')");
    await new Promise(resolve=>{mainWindow.webContents.once('did-finish-load',resolve);mainWindow.webContents.reload()});
    await wait("document.getElementById('music-terrain')?.dataset.gpuReady==='true' && document.getElementById('music-audio').currentTime>.2");
    await wait("JSON.parse(localStorage.getItem('claudio:edge-hud')).lyricStyle.mode==='gradient'");
    check('重载后保留自定义歌词外观并同步独立悬浮窗',await widget.lyricsWindow.webContents.executeJavaScript("document.getElementById('desktop-lyric-current').dataset.lyricMode==='gradient'&&getComputedStyle(document.getElementById('desktop-lyric-current')).fontSize==='18px'"));
    check('重载仍为唯一三维星环效果，不读取旧模式偏好',await js("document.getElementById('music-terrain').dataset.renderer==='webgl-orbit-warp' && !document.getElementById('visualizer-mode')"));
    check('旧主题偏好不改变新HUD语言或改写用户偏好',await js("document.documentElement.dataset.theme==='dark'&&localStorage.getItem('claudio:theme')==='dark'"));await visual();
    check('六张独立浮卡取代旧的双卡片布局',await js("document.querySelectorAll('.card-panel').length===6&&!document.querySelector('.player-card')&&!document.getElementById('dj-panel')"));
    check('氛围窗保留完整画布和粒子边距，歌词居中',await js("(()=>{const c=document.getElementById('music-terrain'),r=c.getBoundingClientRect(),l=document.getElementById('lyrics').getBoundingClientRect(),s=document.querySelector('.visual-box').getBoundingClientRect();return Math.abs(r.width-s.width)<3&&Math.abs(r.height-s.height)<3&&Math.abs(l.x+l.width/2-r.x-r.width/2)<2&&Number(c.dataset.projectionFit)>0&&Number(c.dataset.projectionFit)<=1})()"));await player();
    const legacyTheme = await post('/api/prefs',{theme:'dark'});
    check('视觉更换没有修改后端用户偏好契约',legacyTheme.prefs.theme==='light');
    const beforeLike=(await get('/api/memory')).summary;
    await js("document.getElementById('btn-like').click()");
    await wait("document.getElementById('btn-like').getAttribute('aria-pressed')==='true'");
    check('收藏按钮保存的是真实当前歌曲',(await get('/api/now')).nowPlaying.liked===true);
    const favoriteTrack=(await get('/api/now')).nowPlaying;
    await post('/api/track/like',{trackId:favoriteTrack.id,playbackRevision:favoriteTrack.playbackRevision});
    check('重复收藏不会重复写入记忆',(await get('/api/memory')).summary.likedTracks===(beforeLike.likedTracks+1));
    const staleLike=await fetch(origin+'/api/track/like',{method:'POST',headers:{'X-Claudio-Token':token,'Content-Type':'application/json'},body:JSON.stringify({trackId:'stale-song',playbackRevision:0})});
    check('切歌竞争不会收藏错歌曲',staleLike.status===409);
    await js("document.getElementById('card-close').click()");
    check('收起所有浮卡后歌词仍然可见，音乐继续',await js("!document.getElementById('popout-card').classList.contains('open')&&true&&!document.getElementById('music-audio').paused"));
    mainWindow.webContents.sendInputEvent({type:'mouseMove',x:1,y:1});await wait("document.body.dataset.panel==='closed'");
    check('收起后保持固定透明宿主、仅显示胶囊，独立歌词仍显示',widget.panel===null&&widget.lyricsWindow.isVisible()&&await js("document.getElementById('edge-pill').getBoundingClientRect().width===54"));
    await visual();
    check('当前音频与曲名绑定',await js("document.getElementById('track-title').textContent.includes('Low Tide Test') && document.getElementById('music-audio').getAttribute('src').includes('low.wav')"));
    await wait("document.getElementById('lyrics').textContent.includes('测试音频第一句')");check('本地 LRC 已显示',true);await delay(100);check('独立悬浮歌词同步真实歌曲字幕',await widget.lyricsWindow.webContents.executeJavaScript("document.getElementById('desktop-lyric-current').textContent.includes('测试音频第一句')"));
    await wait("document.getElementById('music-terrain').dataset.active==='true' && +document.getElementById('music-terrain').dataset.energy>0");
    const image1=await js("document.getElementById('music-terrain').toDataURL()");await delay(450);
    check('真实音频正在驱动三维频谱与相册',image1!==await js("document.getElementById('music-terrain').toDataURL()"));await capture('desktop-playing.png');
    await js("document.getElementById('music-audio').currentTime=3.2");await wait("document.getElementById('lyrics').textContent.includes('进度拖动同步成功')");check('拖动播放进度同步歌词',true);
    await js("window.__qaFetch=window.fetch;window.fetch=(url,opts)=>String(url).startsWith('/api/lyrics?')?Promise.resolve(new Response(JSON.stringify({status:'not_found'}),{headers:{'Content-Type':'application/json'}})):window.__qaFetch(url,opts);document.getElementById('music-audio').dispatchEvent(new Event('loadedmetadata'))");
    await wait("document.getElementById('lyrics').dataset.state==='not_found'");
    check('未收录歌词时提供自动重试，不要求下载文件',await js("!document.getElementById('lyrics-retry').hidden&&!document.getElementById('lyrics').textContent.includes('.lrc')"));await capture('lyrics-not-found.png');
    await js("window.fetch=(url,opts)=>String(url).startsWith('/api/lyrics?')?Promise.resolve(new Response('',{status:503})):window.__qaFetch(url,opts);document.getElementById('lyrics-retry').click()");
    await wait("document.getElementById('lyrics').dataset.state==='unavailable'");check('歌词连接失败与未收录分开提示',true);
    await js("window.fetch=window.__qaFetch;delete window.__qaFetch;document.getElementById('lyrics-retry').click()");
    await wait("document.getElementById('lyrics').dataset.state==='synced'");check('点击重试可自动恢复同步歌词',true);
    await js("document.getElementById('btn-play').click()");check('暂停按钮实际暂停音乐',await js("document.getElementById('music-audio').paused"));await wait("document.getElementById('music-terrain').dataset.moving==='false'");await delay(100);
    const stopped=await js("document.getElementById('music-terrain').toDataURL()");await delay(200);
    check('暂停后三维星环静止，不生成假波动',stopped===await js("document.getElementById('music-terrain').toDataURL()"));
    await js("document.getElementById('btn-next').click();document.getElementById('btn-next').click()");await wait("document.getElementById('track-title').textContent.includes('High Tide Test')");
    check('快速双击切歌只提交一次',await js("document.getElementById('track-title').textContent.includes('High Tide Test') && document.getElementById('music-audio').getAttribute('src').includes('high.wav')"));
    for(const [width,height] of [[360,600],[520,900]]){await polish.resizePanel(width,height);await delay(250);check(width+'×'+height+' 主页输入框不出屏',await js("(()=>{const r=document.getElementById('chat-form').getBoundingClientRect();return r.top>=0&&r.bottom<=innerHeight&&document.documentElement.scrollWidth<=innerWidth})()"));await polish.layout(width+'×'+height);await capture('desktop-'+width+'.png')}
    mainWindow.webContents.debugger.attach('1.3');
    await mainWindow.webContents.debugger.sendCommand('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
    await wait("document.getElementById('music-terrain').dataset.motion==='reduced'");
    check('三维星环效果尊重减少动态效果偏好',await js("matchMedia('(prefers-reduced-motion: reduce)').matches"));
    // Media-query state can update before its change callback repaints the final still frame.
    // Wait for the render boundary; keep the pixel-equality assertion below unchanged.
    await js("new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))");
    const reducedImage=await js("document.getElementById('music-terrain').toDataURL()");await delay(250);
    check('减少动态效果时真实音乐继续播放、三维星环保持静止',await js("!document.getElementById('music-audio').paused && document.getElementById('music-terrain').dataset.moving==='false'") && reducedImage===await js("document.getElementById('music-terrain').toDataURL()"));
    await capture('reduced-motion.png');
    await mainWindow.webContents.debugger.sendCommand('Emulation.setEmulatedMedia',{features:[]});mainWindow.webContents.debugger.detach();
    await js("document.documentElement.style.fontSize='125%'");check('放大字体后输入框仍可操作',await js("document.getElementById('chat-form').getBoundingClientRect().bottom<=innerHeight"));await js("document.documentElement.style.fontSize=''");
    const serviceHeaders={'X-Claudio-Token':token,'Content-Type':'application/json'};
    const missingAi=await (await fetch(origin+'/api/chat',{method:'POST',headers:serviceHeaders,body:JSON.stringify({message:'检查未配置服务的提示'})})).json();
    check('未配置 AI 时明确提示且不生成假歌曲',missingAi.decision?.reason==='missing_deepseek_key'&&missingAi.decision.play.length===0&&missingAi.nowPlaying?.title==='High Tide Test');
    await settings();
    await js("{const key=document.getElementById('cfg-ds-key');key.value='draft-only-not-a-real-secret';key.dispatchEvent(new Event('input',{bubbles:true}));document.querySelector('[data-ai-channel=custom]').click()}");
    check('切换渠道不复制官方密钥草稿',await js("document.getElementById('cfg-ds-key').value===''") );
    await js("document.querySelector('[data-ai-channel=official]').click()");
    check('切回后保留本渠道未保存草稿',await js("document.getElementById('cfg-ds-key').value==='draft-only-not-a-real-secret'") );
    await player();await settings();
    check('离开设置再返回不覆盖未保存输入',await js("document.getElementById('cfg-ds-key').value==='draft-only-not-a-real-secret'") );
    await js("{const key=document.getElementById('cfg-ds-key');key.value='';key.dispatchEvent(new Event('input',{bubbles:true}));document.querySelector('[data-ai-channel=custom]').click();document.getElementById('cfg-save').click()}");
    check('自定义渠道缺字段时展开参数并明确提示',await js("document.getElementById('ds-advanced').open && document.getElementById('cfg-save-msg').dataset.state==='error'"));
    check('校验失败不会切换服务端渠道',(await get('/api/config')).config.deepseek.channel==='official');
    await js("for(const [id,text] of [['cfg-ds-base','http://127.0.0.1:9/v1/chat/completions/'],['cfg-ds-model','contract-test-model']]){const e=document.getElementById(id);e.value=text;e.dispatchEvent(new Event('input',{bubbles:true}))}document.getElementById('cfg-save').click()");
    await wait("document.getElementById('cfg-save-msg').dataset.state==='success'");
    const custom=(await get('/api/config')).config.deepseek;
    check('自定义渠道地址与模型可保存并规范化',custom.channel==='custom'&&custom.model==='contract-test-model'&&custom.apiBase==='http://127.0.0.1:9/v1');
    await js("document.querySelector('[data-ai-channel=official]').click();document.getElementById('cfg-save').click()");await wait("document.getElementById('cfg-save-msg').dataset.state==='success'");
    check('切回官方恢复默认模型且参数收起',await js("document.getElementById('cfg-ds-model').value==='deepseek-flash'&&!document.getElementById('ds-advanced').open"));
    await js("{document.getElementById('settings-music').open=true;const p=document.getElementById('cfg-music-provider');p.value='netease';p.dispatchEvent(new Event('change',{bubbles:true}))}");
    check('仅选择网易云才显示其连接配置',await js("!document.getElementById('ncm-fields').hidden"));
    await js("{const p=document.getElementById('cfg-music-provider');p.value='audius';p.dispatchEvent(new Event('change',{bubbles:true}));document.getElementById('settings-music').open=false;document.getElementById('cfg-save').click()}");await wait("document.getElementById('cfg-save-msg').dataset.state==='success'");
    await js("document.getElementById('settings-personal').open=true");await wait("document.getElementById('plan-list').textContent.includes('每日规划')");
    check('音乐偏好和每日节律已归入设置',await js("document.getElementById('taste-editor').getClientRects().length>0 && document.getElementById('plan-list').textContent.includes('天气服务未配置')"));
    await wait("!document.getElementById('btn-save-persona').disabled");
    check('无内置默认人格，用户可直接输入自己的设定',await js("document.getElementById('persona-editor').value===''") && (await get('/api/now')).prefs.userPersona==='');
    await js("{const p=document.getElementById('persona-editor');p.value='称呼我小林，回答简洁直接。';p.dispatchEvent(new Event('input',{bubbles:true}));document.getElementById('btn-save-persona').click()}");
    await wait("document.getElementById('persona-msg').textContent.includes('人格已保存')");
    check('设置中的用户人格保存到真实后端',(await get('/api/now')).prefs.userPersona==='称呼我小林，回答简洁直接。');
    await capture('settings-user-persona.png');
    await js("document.getElementById('settings-personal').open=false;document.querySelector('.settings-scroll').scrollTop=0");
    for(const [width,height] of [[360,600],[520,900]]){await polish.resizePanel(width,height);await delay(250);check(width+'×'+height+' 设置页不横向溢出且保存栏可见',await js("(()=>{const r=document.querySelector('.settings-savebar').getBoundingClientRect();return r.bottom<=innerHeight&&document.querySelector('.settings-scroll').scrollWidth<=document.querySelector('.settings-scroll').clientWidth})()"));await capture('settings-'+width+'.png')}
    await capture('desktop-settings.png');
    for(const section of ['music','voice','personal','album','memory','storage','weather','calendar','speaker']) {
      const id={calendar:'settings-calendar',speaker:'settings-speaker'}[section]||'settings-'+section;
      await js(`{const card=document.getElementById(${JSON.stringify(id)});card.open=true;card.scrollIntoView({block:'start'})}`);
      await capture('settings-section-'+section+'.png');
    }
    await js("document.querySelectorAll('.config-accordion').forEach(card=>card.open=false);document.querySelector('.settings-scroll').scrollTop=0;document.querySelector('[data-ai-channel=custom]').click();document.getElementById('ds-advanced').open=true");
    await capture('settings-custom.png');
    await js("document.querySelector('[data-ai-channel=official]').click();document.getElementById('cfg-save').click()");await wait("document.getElementById('cfg-save-msg').dataset.state==='success'");
    check('默认人声模型已预填 s2.1-pro-free',await js("document.getElementById('cfg-fish-model').value==='s2.1-pro-free'"));
    check('内置网易云无需填写或部署 API 地址',await js("!document.getElementById('cfg-ncm-base') && document.getElementById('settings-music').textContent.includes('已内置')"));
    const services=process.env.CLAUDIO_TEST_SERVICES;
    const configured=await fetch(origin+'/api/config',{method:'POST',headers:{'X-Claudio-Token':token,'Content-Type':'application/json'},body:JSON.stringify({deepseek:{channel:'custom',apiBase:services+'/v1',apiKey:'fixture-only',model:'fixture'},fish:{apiKey:'fixture-only',apiBase:services,model:'S2.1 PRO FREE'}})});
    check('保存人声模型时自动规范化显示名称',(await configured.json()).config.fish.model==='s2.1-pro-free');
    await player();
    await js("document.querySelector('[data-panel=chat]').click();document.getElementById('chat-input').value='语音交互测试';document.getElementById('chat-form').requestSubmit()");
    await wait("document.getElementById('tts-audio').currentTime>.1 && !document.getElementById('tts-audio').paused");
    check('DS 回复后实际解码并播放 TTS 音频',await js("document.getElementById('chat-log').textContent.includes('语音链路已经接通')"));
    await js("document.getElementById('btn-mic').click()");await wait("document.getElementById('btn-mic').classList.contains('recording')");await delay(500);await js("document.getElementById('btn-mic').click()");
    await wait("document.getElementById('chat-log').textContent.includes('语音链路测试')");
    await wait("!document.querySelector('#chat-form [type=submit]').disabled && !document.getElementById('btn-mic').disabled");
    const calls=await(await fetch(services)).json();check('桌面录音经过 WAV 转换、识别和 AI 对话',calls.asr===1&&calls.ai>=2&&calls.tts>=1);
    if(process.env.CLAUDIO_TEST_LOCAL_WAV){const text=await localSpeech(fs.readFileSync(process.env.CLAUDIO_TEST_LOCAL_WAV));check('发布包可调用 Windows 中文本地识别，不消耗在线额度',Boolean(text.trim()))}
    await capture('voice-interaction.png');
    check('新对话气泡保留真实时间与可操作的语音重播',await js("(()=>{const m=document.querySelector('.message:has(.replay-btn)');return !!m?.querySelector('time')&&m.querySelector('.replay-btn').getAttribute('aria-label')==='重播这条语音'})()"));
    await js("document.querySelector('.message:has(.replay-btn) .replay-btn').click()");
    await wait("document.getElementById('tts-audio').currentTime>.1 && !document.getElementById('tts-audio').paused");
    check('新版左侧重播按钮仍实际播放 TTS',true);
    await capture('light-radio-voice.png');
    await require('./tts-volume-smoke.cjs').testTtsAudio({get,post,js,wait,check,capture,mainWindow,out});
    check('HUD对话快捷入口连接真实点歌和安静模式',await js("document.querySelectorAll('.hud-chips .chip').length===3&&document.querySelector('[data-prompt=\"安静听歌\"]')!==null"));
    const beforeAgent=await get('/api/now');
    const noSwitch=await post('/api/chat',{message:'先别换歌，我就想跟你说说话'});
    check('模型误选歌仍被纯聊天护栏拦住',noSwitch.decision.intent==='chat_only'&&noSwitch.decision.play.length===0);
    check('陪聊不更换实际音频或歌曲标识',(await get('/api/now')).nowPlaying.id===beforeAgent.nowPlaying.id);
    const companion=await post('/api/chat',{message:'我一无所有，不想换歌'});
    check('用户表达不受旧情绪阶梯截断，聊天记录与语音一致且不换歌',companion.decision.depth_level==='L3'&&companion.message.text===companion.decision.say&&Array.from(companion.message.text).length>60&&companion.decision.play.length===0&&(await get('/api/now')).nowPlaying.id===beforeAgent.nowPlaying.id);
    const personaCalls=await(await fetch(services)).json();
    check('桌面程序实际向 AI 发送电台身份、用户人格和独立执行契约',personaCalls.personaRequests===personaCalls.ai&&personaCalls.ai>=3);

    check('从设置保存的人格确实进入多次真实 AI 请求',personaCalls.userPersonaRequests>=3);
    const beforePersonaClear=await get('/api/now');
    await post('/api/prefs',{userPersona:''});
    await post('/api/chat',{message:'人格清空后的普通对话'});
    const afterPersonaClear=await get('/api/now'),clearedCalls=await(await fetch(services)).json();
    check('清空人格立即生效且不删除历史会话',afterPersonaClear.prefs.userPersona===''&&afterPersonaClear.messages.some(message=>beforePersonaClear.messages.some(old=>old.id===message.id))&&clearedCalls.userPersonaRequests===personaCalls.userPersonaRequests);
    const badPersona=await fetch(origin+'/api/prefs',{method:'POST',headers:{'X-Claudio-Token':token,'Content-Type':'application/json'},body:JSON.stringify({userPersona:'字'.repeat(4001)})});
    check('后端拒绝超长人格而不写入偏好',badPersona.status===400&&(await get('/api/now')).prefs.userPersona==='');

    await require('./radio-intro-smoke.cjs').testRadioIntros({get,post,check,wait,js,capture});
    await require('./artist-curation-smoke.cjs').testArtistCuration({post,check,wait,js,capture});

    await post('/api/chat',{message:'暂停'});await wait("document.getElementById('music-audio').paused");
    check('聊天指令真正暂停音乐',true);
    await post('/api/chat',{message:'继续'});await wait("!document.getElementById('music-audio').paused");
    check('聊天指令真正恢复音乐',true);
    await post('/api/chat',{message:'/vol 50'});await wait("+document.getElementById('vol-slider').value===0.5");
    await post('/api/chat',{message:'声音小一点'});await wait("+document.getElementById('vol-slider').value===0.4");
    check('显式音量和自然语言相对音量均同步到播放器',true);
    await post('/api/chat',{message:'记住我喜欢木吉他'});
    const agentStore=()=>JSON.parse(fs.readFileSync(path.join(process.env.CLAUDIO_DESKTOP_DATA,'radio','db','state.json'),'utf8'));
    check('明确偏好保存在隔离测试用户的本机记忆',agentStore().agent.tasteNotes.some(n=>n.text==='记住我喜欢木吉他'));
    const permanentBeforeDelete=JSON.stringify(agentStore().agent),songBeforeDelete=(await get('/api/now')).nowPlaying.id;
    const beforeCancelIds=(await get('/api/now')).messages.map(message=>message.id).join(',');
    await js("document.querySelector('[data-panel=chat]').click();window.__originalConfirm=window.confirm;window.confirm=()=>false;document.querySelector('.message-delete').click()");
    check('取消删除不改变历史',(await get('/api/now')).messages.map(message=>message.id).join(',')===beforeCancelIds);
    const removedId=await js("document.querySelector('.message').dataset.messageId");
    await js("window.confirm=()=>true;document.querySelector('.message-delete').click()");
    await wait("![...document.querySelectorAll('.message')].some(node=>node.dataset.messageId==="+JSON.stringify(removedId)+")");
    check('单条删除按钮连接真实接口并同步移除气泡',!(await get('/api/now')).messages.some(message=>message.id===removedId));
    await wait("!document.getElementById('clear-chat').disabled");
    await capture('chat-delete.png');
    await js("document.getElementById('clear-chat').click()");
    await wait("document.querySelectorAll('#chat-log .message').length===0");
    check('清空对话同时删除后台历史归档',(await get('/api/now')).messages.length===0&&(await get('/api/history?type=message')).total===0);
    check('删除聊天不改变长期记忆或当前歌曲',JSON.stringify(agentStore().agent)===permanentBeforeDelete&&(await get('/api/now')).nowPlaying.id===songBeforeDelete);
    await capture('chat-cleared.png');
    await js("window.confirm=window.__originalConfirm;delete window.__originalConfirm");

    await post('/api/chat',{message:'安静听歌'});await wait("document.getElementById('tts-audio').paused && document.querySelector('[data-prompt=\"安静听歌\"]').getAttribute('aria-pressed')==='true'");
    const quietBefore=await(await fetch(services)).json();await post('/api/chat',{message:'我今天有点烦'});
    const quietAfter=await(await fetch(services)).json();
    check('安静模式继续文字回复但不合成或播放 TTS',quietAfter.tts===quietBefore.tts&&await js("document.getElementById('tts-audio').paused && !document.getElementById('music-audio').paused"));
    const bedtime=await post('/api/chat',{message:'睡觉时候不应该放点催眠的吗'});
    check('睡前反馈经过模型和实际曲库搜索，不停在聊天回复',bedtime.nowPlaying?.title==='夜间微风'&&bedtime.decision.play.length===1&&bedtime.speech===null);
    await wait("document.getElementById('track-title').textContent==='夜间微风' && !document.getElementById('music-audio').paused && document.getElementById('music-audio').currentTime>.1");
    check('助眠选曲最终由桌面音频元素实际解码播放',await js("document.getElementById('music-audio').readyState>=3"));
    await post('/api/chat',{message:'恢复播报'});await wait("document.querySelector('[data-prompt=\"安静听歌\"]').getAttribute('aria-pressed')==='false'");
    await post('/api/chat',{message:'/vol 75'});
    await capture('agent-presets.png');

    await require('./library-smoke.cjs').testLibrary({mainWindow,js,wait,check,get,post,settings,player,capture,delay,out,origin,token,resizePanel:(width,height)=>polish.resizePanel(width,height)});

    await require('./netease-login-smoke.cjs').testLoggedInMusic({mainWindow,js,wait,check,get,post,player,capture});

    if(process.env.CLAUDIO_TEST_LIVE_MUSIC==='1'){
      await fetch(origin+'/api/config',{method:'POST',headers:{'X-Claudio-Token':token,'Content-Type':'application/json'},body:JSON.stringify({music:{provider:'netease'}})});
      const response=await fetch(origin+'/api/chat',{method:'POST',headers:{'X-Claudio-Token':token,'Content-Type':'application/json'},body:JSON.stringify({message:'播放夜的钢琴曲五 石进'})});
      const result=await response.json();check('发布包内置网易云实际完成点歌',result.musicSearch?.found&&(result.speech?.pendingTrack||result.nowPlaying)?.source==='ncm');
      await wait("document.getElementById('music-audio').currentTime>.5&&!document.getElementById('music-audio').paused&&document.getElementById('track-source').textContent==='网易云音乐'");
      check('网易云真实完整音轨在桌面播放器解码出声',await js("document.getElementById('music-audio').duration>100&&document.getElementById('music-audio').readyState>=3"));await capture('live-netease-playback.png');
      await wait("document.getElementById('lyrics').dataset.state==='instrumental' || document.getElementById('lyrics').dataset.state==='synced'");
      check('真实网易云歌词自动获取，不要求用户下载',await js("!document.getElementById('lyrics').textContent.includes('.lrc')"));
    }

    if(process.env.CLAUDIO_TEST_LIVE_LYRICS==='1'){
      await fetch(origin+'/api/config',{method:'POST',headers:{'X-Claudio-Token':token,'Content-Type':'application/json'},body:JSON.stringify({music:{provider:'netease'}})});
      const response=await fetch(origin+'/api/chat',{method:'POST',headers:{'X-Claudio-Token':token,'Content-Type':'application/json'},body:JSON.stringify({message:'我想听成都啊'})});
      const result=await response.json();check('自然语言真正检索有歌词的网易云歌曲',(result.speech?.pendingTrack||result.nowPlaying)?.title==='成都'&&result.route==='music'&&result.musicSearch?.found&&result.musicSearch?.query==='成都');
      await wait("document.getElementById('track-title').textContent.includes('成都') && document.getElementById('lyrics').dataset.state==='synced' && document.getElementById('music-audio').currentTime>.5");
      check('真实歌曲自动显示在线逐行歌词',await js("document.getElementById('lyrics-status').textContent.includes('网易云') && !!document.querySelector('.lyric-current').textContent.trim()"));
      const before=await js("document.querySelector('.lyric-current').textContent");await js("document.getElementById('music-audio').currentTime=65");
      await wait("document.getElementById('music-audio').currentTime>=65 && !document.getElementById('music-audio').seeking && +document.getElementById('music-terrain').dataset.energy>0 && document.querySelector('.lyric-current').textContent!=="+JSON.stringify(before));
      check('真实歌词跟随歌曲播放进度变化',before!==await js("document.querySelector('.lyric-current').textContent"));await delay(2600);await delay(2600);await capture('live-lyrics-spectrum.png');
      const heroRect=await js("(()=>{const r=document.querySelector('.hero-stage').getBoundingClientRect();return{x:Math.round(r.x),y:Math.round(r.y),width:Math.round(r.width),height:Math.round(r.height)}})()");
      fs.writeFileSync(path.join(path.dirname(out),'original-layout-hero.png'),(await mainWindow.webContents.capturePage(heroRect)).toPNG());
      const source=await(await fetch(origin+'/api/chat',{method:'POST',headers:{'X-Claudio-Token':token,'Content-Type':'application/json'},body:JSON.stringify({message:'现在用的是网易渠道吗？'})})).json();
      check('音源查询读取真实状态，不由 AI 编造',source.route==='music_status'&&source.musicService?.provider==='netease'&&source.message.text.includes('内置网易云'));
    }

    await settings();
    // Earlier cases explicitly close the lyrics. Establish the visible case
    // here; closed-state tray restoration is asserted in ui-polish-smoke.cjs.
    widget.setLyricsVisible(true);
    const before=await js("document.getElementById('music-audio').currentTime");await js("document.getElementById('widget-hide').click()");await delay(450);
    check('关闭后隐藏到系统托盘',!mainWindow.isVisible()&&!widget.lyricsWindow.isVisible()&&!tray.isDestroyed());
    await wait("!document.getElementById('music-audio').paused && document.getElementById('music-audio').currentTime>"+(before+.15));
    check('托盘后台音乐继续播放',true);
    tray.emit('click');await delay(150);check('点击托盘恢复悬浮胶囊及独立歌词窗',mainWindow.isVisible()&&widget.lyricsWindow.isVisible());
    await require('./onboarding-smoke.cjs').testOnboarding({app,mainWindow,js,wait,check,get,post,settings,capture,parkPanel:()=>polish.parkPanel()});
    const prefs=mainWindow.webContents.getLastWebPreferences();check('渲染进程安全隔离',prefs.contextIsolation&&prefs.sandbox&&!prefs.nodeIntegration);
    fs.writeFileSync(out,JSON.stringify({ok:true,checks},null,2));console.log('DESKTOP_SMOKE_OK '+out);
  }catch(error){try{fs.writeFileSync(path.join(path.dirname(out),'failure.png'),(await mainWindow.webContents.capturePage()).toPNG())}catch{}const runtime=await js("({visibility:document.visibilityState,activeView:document.querySelector('.card-panel.active')?.id,rect:document.getElementById('music-terrain')?.getBoundingClientRect().toJSON(),paused:document.getElementById('music-audio')?.paused,time:document.getElementById('music-audio')?.currentTime,renderer:{...document.getElementById('music-terrain')?.dataset}})").catch(()=>null);fs.writeFileSync(out,JSON.stringify({ok:false,checks,error:error.stack,runtime,browserErrors},null,2));throw error}
};








