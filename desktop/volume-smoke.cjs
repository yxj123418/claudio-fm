exports.testVolumeControls=async function({get,post,js,wait,check,capture,widget,volumeShortcuts}) {
  const initial=(await get('/api/now')).prefs,original=initial.volume,position={edge:widget.edge,anchor:{...widget.anchor}};
  const persist=async value=>{for(let i=0;i<30;i++){if(Math.abs((await get('/api/now')).prefs.volume-value)<.001)return;await new Promise(r=>setTimeout(r,50))}throw Error('Volume preference did not persist: '+value)};
  try {
    await post('/api/prefs',{volume:.5});await wait("document.getElementById('vol-slider').value==='0.5'");
    await js("document.getElementById('open-volume').click()");await wait("document.body.dataset.panel==='volume'");
    check('悬浮栏音量快捷入口可打开独立小面板',await js("document.getElementById('panel-volume').checkVisibility()&&document.getElementById('open-volume').getAttribute('aria-expanded')==='true'"));
    await js("document.getElementById('volume-up').click()");await persist(.55);
    check('音量加键每次5%，快捷滑块与原播放滑块同步',await js("document.getElementById('quick-volume-slider').value==='0.55'&&document.getElementById('vol-slider').value==='0.55'&&document.getElementById('metric-volume').textContent==='55%'"));
    await js("document.getElementById('volume-down').click()");await persist(.5);
    await js("document.getElementById('open-volume').dispatchEvent(new WheelEvent('wheel',{deltaY:100,bubbles:true,cancelable:true}))");await persist(.45);
    check('悬停图标滚轮直接降低音量且持久化',await js("document.getElementById('quick-volume-value').textContent==='45%'"));
    await js("document.getElementById('volume-mute').click()");await persist(0);
    check('一键静音同时作用于音乐与播报，不暂停或切歌',await js("document.getElementById('music-audio').volume===0&&document.getElementById('tts-audio').volume===0&&!document.getElementById('music-audio').paused&&document.getElementById('volume-mute').getAttribute('aria-pressed')==='true'"));
    await js("document.getElementById('volume-mute').click()");await persist(.45);await wait("Math.abs(document.getElementById('music-audio').volume-.45)<.001");
    check('取消静音恢复之前45%而不是强制最大音量',await js("document.getElementById('tts-audio').volume===.45&&document.getElementById('quick-volume-slider').value==='0.45'"));
    const reported=await js('window.claudioDesktop.volumeShortcutStatus()');
    check('三个全局按键注册结果经安全桥接传到界面',reported.length===3&&reported.every((b,i)=>b.registered===volumeShortcuts.bindings[i].registered));
    widget.hide();volumeShortcuts.dispatch('volume-up');await persist(.5);await wait("Math.abs(document.getElementById('music-audio').volume-.5)<.001");
    check('隐藏到托盘时全局快捷键处理链仍能调节音量',!widget.mainWindow.isVisible()&&await js("document.getElementById('vol-slider').value==='0.5'&&document.getElementById('tts-audio').volume===.5"));
    volumeShortcuts.dispatch('volume-mute');await persist(0);volumeShortcuts.dispatch('volume-mute');await persist(.5);
    widget.show();await wait("!document.hidden");
    await js("document.getElementById('quick-volume-slider').value='1';document.getElementById('quick-volume-slider').dispatchEvent(new Event('input',{bubbles:true}));document.getElementById('volume-up').click()");await persist(1);
    check('快捷音量最大100%不越界',await js("document.getElementById('vol-slider').value==='1'"));
    await post('/api/prefs',{volume:.45});await wait("document.getElementById('quick-volume-slider').value==='0.45'");
    await js("document.getElementById('tts-volume-slider').value='2';document.getElementById('tts-volume-slider').dispatchEvent(new Event('input',{bubbles:true}))");
    await wait("document.getElementById('tts-volume-value').textContent==='200%'");
    for(let i=0;i<30&&(await get('/api/now')).prefs.ttsVolume!==2;i++)await new Promise(resolve=>setTimeout(resolve,50));
    check('独立播报滑块保存200%，不改变音乐与总音量',(await get('/api/now')).prefs.ttsVolume===2&&await js("document.getElementById('quick-volume-slider').value==='0.45'"));
    await post('/api/prefs',{ttsVolume:9});await wait("document.getElementById('tts-volume-slider').value==='3'");
    check('后端将超范围播报音量限制为300%',(await get('/api/now')).prefs.ttsVolume===3);
    await post('/api/prefs',{ttsVolume:'invalid'});check('非法播报音量不覆盖已保存偏好',(await get('/api/now')).prefs.ttsVolume===3);
    await post('/api/prefs',{ttsVolume:-1});await wait("document.getElementById('tts-volume-slider').value==='0'");
    check('播报单独静音不会静音音乐',await js("document.getElementById('tts-audio').volume===0&&document.getElementById('music-audio').volume>0&&document.getElementById('volume-mute').getAttribute('aria-pressed')==='false'"));
    await js("document.getElementById('tts-volume-reset').click()");
    await wait("document.getElementById('tts-volume-value').textContent==='100%'&&document.getElementById('tts-volume-reset').disabled");
    check('恢复原音量按钮恢复100%并保持总音量',await js("document.getElementById('quick-volume-slider').value==='0.45'"));
    await post('/api/prefs',{ttsVolume:2});await wait("document.getElementById('tts-volume-value').textContent==='200%'");
    await js("document.getElementById('card-close').click()");await wait("document.body.dataset.panel==='closed'");widget.edge='top';const area=widget.area();widget.anchor={x:area.x+Math.round((area.width-352)/2),y:area.y};widget.layout();
    await wait("document.body.dataset.orientation==='horizontal'");await js("document.getElementById('open-volume').click()");
    await wait("document.body.dataset.orientation==='horizontal'&&document.body.dataset.panel==='volume'&&document.getElementById('popout-card').getBoundingClientRect().width>0");await capture('volume-shortcut-horizontal.png');
    check('横向音量入口完整显示且卡片位于屏幕内',await js("(()=>{const r=document.getElementById('popout-card').getBoundingClientRect(),b=document.getElementById('open-volume').getBoundingClientRect();return b.width>0&&b.left>=0&&b.right<=innerWidth&&r.left>=0&&r.right<=innerWidth&&r.bottom<=innerHeight})()"));
  } finally {
    await post('/api/prefs',{volume:original,ttsVolume:initial.ttsVolume});widget.show();widget.edge=position.edge;widget.anchor=position.anchor;widget.layout();await js("document.querySelector('[data-panel=player]').click()");
  }
};
