const fs=require('node:fs');
const path=require('node:path');
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
exports.testTtsAudio=async function({get,post,js,wait,check,capture,mainWindow,out}) {
  const initial=(await get('/api/now')).prefs;
  try {
    // Observe the real shared runtime objects, without adding testing hooks to production.
    const connected=await js(`(async()=>{
      const {TtsOutput}=await import('/tts-output.js');
      const {MusicVisualizer}=await import('/audio-visualizer.js');
      const set=TtsOutput.prototype.setVolume,unlock=MusicVisualizer.prototype.unlock;
      TtsOutput.prototype.setVolume=function(...args){window.__qaSpeech=this;return set.apply(this,args)};
      MusicVisualizer.prototype.unlock=function(...args){window.__qaMusic=this;return unlock.apply(this,args)};
      try {
        const slider=document.getElementById('tts-volume-slider');slider.value='1.05';slider.dispatchEvent(new Event('input',{bubbles:true}));
        await window.__qaSpeech.unlock();
        return window.__qaSpeech.context===window.__qaMusic.context && window.__qaSpeech.source.mediaElement.id==='tts-audio' && window.__qaSpeech.state==='ready';
      } finally {TtsOutput.prototype.setVolume=set;MusicVisualizer.prototype.unlock=unlock}
    })()`);
    check('TTS 实际媒体源接入独立增益并复用音乐 AudioContext',connected);
    // Let the UI's 250ms save finish before applying the baseline via the API.
    for(let i=0;i<40&&(await get('/api/now')).prefs.ttsVolume!==1.05;i++)await delay(50);
    if((await get('/api/now')).prefs.ttsVolume!==1.05)throw Error('TTS capture preference did not settle');
    await post('/api/prefs',{volume:.4,ttsVolume:1});
    await wait("document.getElementById('tts-volume-slider').value==='1'");
    await js(`(()=>{
      const out=window.__qaSpeech,c=out.context;window.__qaTtsLoop=out.audio.loop;
      out.audio.loop=true;
      const analyser=c.createAnalyser(),silent=c.createGain();analyser.fftSize=2048;silent.gain.value=0;
      const input=c.createAnalyser();input.fftSize=2048;
      out.source.connect(input);input.connect(silent);
      out.gain.connect(analyser);analyser.connect(silent);silent.connect(c.destination);
      window.__qaTtsMeter={analyser,input,silent};document.querySelector('.replay-btn').click();
    })()`);
    await wait("!document.getElementById('tts-audio').paused&&document.getElementById('tts-audio').currentTime>.1");
    // Compare simultaneous input/output PCM, not different phases of the voice envelope.
    const measure=()=>js(`(async()=>{const {analyser,input}=window.__qaTtsMeter,buffer=new Float32Array(analyser.fftSize),raw=new Float32Array(input.fftSize);let power=0,rawPower=0;for(let i=0;i<8;i++){analyser.getFloatTimeDomainData(buffer);input.getFloatTimeDomainData(raw);power+=buffer.reduce((sum,x)=>sum+x*x,0)/buffer.length;rawPower+=raw.reduce((sum,x)=>sum+x*x,0)/raw.length;await new Promise(resolve=>setTimeout(resolve,20))}return {input:Math.sqrt(rawPower/8),output:Math.sqrt(power/8),gain:Math.sqrt(power/rawPower)}})()`);
    await delay(220);const baseline=await measure();
    await js("document.getElementById('tts-volume-slider').value='2';document.getElementById('tts-volume-slider').dispatchEvent(new Event('input',{bubbles:true}))");
    await delay(220);const boosted=await measure();
    fs.writeFileSync(path.join(path.dirname(out),'tts-volume-audio.json'),JSON.stringify({baseline,boosted,state:await js("({level:window.__qaSpeech.level,master:window.__qaSpeech.master,gain:window.__qaSpeech.gain.gain.value,volume:window.__qaSpeech.audio.volume,time:window.__qaSpeech.audio.currentTime,paused:window.__qaSpeech.audio.paused,context:window.__qaSpeech.context.state})")},null,2));
    check('真实解码的 TTS 音频在200%时信号约为100%的两倍',baseline.input>.005&&Math.abs(baseline.gain-1)<.03&&boosted.gain>1.9&&boosted.gain<2.1);
    check('放大播报不抬高音乐，原背景音乐压低逻辑继续生效',await js("Math.abs(document.getElementById('music-audio').volume-.088)<.002&&document.getElementById('quick-volume-slider').value==='0.4'&&window.__qaSpeech.level===2"));
    await js("document.getElementById('tts-volume-slider').value='0';document.getElementById('tts-volume-slider').dispatchEvent(new Event('input',{bubbles:true}))");
    await delay(380);
    check('单独关闭播报立即无声，并解除背景压低且不打断语音进度',await js("document.getElementById('tts-audio').volume===0&&!document.getElementById('tts-audio').paused&&Math.abs(document.getElementById('music-audio').volume-.4)<.002"));
    await post('/api/prefs',{ttsVolume:2});await wait("document.getElementById('tts-volume-value').textContent==='200%'");
    await js("document.getElementById('volume-mute').click()");
    check('总静音立即同时关闭音乐与已放大的播报',await js("document.getElementById('tts-audio').volume===0&&document.getElementById('music-audio').volume===0&&window.__qaSpeech.level===2"));
    await js("document.getElementById('volume-mute').click()");
    check('取消总静音保留200%播报设置',await js("document.getElementById('tts-audio').volume===.4&&document.getElementById('tts-volume-value').textContent==='200%'"));
    const rendered=await js(`(async()=>{
      const {createTtsGainPath}=await import('/tts-output.js');
      async function render(level,amplitude){
        const c=new OfflineAudioContext(1,24000,48000),source=c.createBufferSource(),b=c.createBuffer(1,24000,48000),data=b.getChannelData(0);
        for(let i=0;i<data.length;i++)data[i]=amplitude*Math.sin(2*Math.PI*440*i/48000);
        source.buffer=b;const path=createTtsGainPath(c,source);path.gain.gain.value=level;source.start();
        const output=(await c.startRendering()).getChannelData(0).slice(4800);let square=0,peak=0;for(const x of output){square+=x*x;peak=Math.max(peak,Math.abs(x))}
        return {rms:Math.sqrt(square/output.length),peak};
      }
      return {normal:await render(1,.2),boost:await render(2,.2),loud:await render(3,.8)};
    })()`);
    check('独立音频渲染确认原音量不被压缩、200%是真实增益',Math.abs(rendered.normal.rms-Math.SQRT1_2*.2)<.002&&Math.abs(rendered.boost.rms/rendered.normal.rms-2)<.02);
    check('300%强信号经过峰值压缩，而非直接输出2.4倍满幅',rendered.loud.peak<1.15&&rendered.loud.peak>0.5);
    await js("document.getElementById('open-volume').click()");await wait("document.body.dataset.panel==='volume'");await capture('tts-volume-200.png');
    check('音量浮卡的播报控件完整落在卡片内',await js("(()=>{const card=document.getElementById('popout-card').getBoundingClientRect(),slider=document.getElementById('tts-volume-slider').getBoundingClientRect(),text=document.getElementById('tts-volume-hint').getBoundingClientRect();return slider.width>100&&slider.left>=card.left&&slider.right<=card.right&&text.bottom<=card.bottom})()"));
    mainWindow.focus();await js("document.getElementById('tts-volume-slider').focus()");
    mainWindow.webContents.sendInputEvent({type:'keyDown',keyCode:'Right'});mainWindow.webContents.sendInputEvent({type:'keyUp',keyCode:'Right'});
    await wait("document.getElementById('tts-volume-slider').value==='2.05'");
    check('播报滑块支持真实方向键调节',await js("document.getElementById('tts-volume-value').textContent==='205%'"));
    await js("document.getElementById('tts-volume-slider').value='2';document.getElementById('tts-volume-slider').dispatchEvent(new Event('input',{bubbles:true}));window.__qaSpeech.audio.loop=false;document.getElementById('open-settings').click()");
    await wait("document.getElementById('config-form').dataset.loaded==='true'");
    await js("document.getElementById('settings-voice').open=true;document.getElementById('test-tts').click()");
    await wait("document.getElementById('test-tts-state').textContent==='试听已就绪'&&!document.getElementById('tts-audio').paused&&document.getElementById('tts-audio').currentTime>.1");
    check('设置试听同样使用用户选择的200%播报增益',await js("window.__qaSpeech.level===2&&Math.abs(window.__qaSpeech.gain.gain.value-2)<.01"));
    await js("document.querySelector('#settings-voice [data-open=volume]').click()");await wait("document.body.dataset.panel==='volume'");
    check('电台人声设置可直接打开播报音量',await js("document.getElementById('tts-volume-slider').checkVisibility()"));
  } finally {
    await js(`(()=>{const out=window.__qaSpeech,meter=window.__qaTtsMeter;if(meter){out.gain.disconnect(meter.analyser);out.source.disconnect(meter.input);meter.analyser.disconnect();meter.input.disconnect();meter.silent.disconnect()}if(out){out.audio.loop=window.__qaTtsLoop??false;if(!out.audio.paused&&Number.isFinite(out.audio.duration))out.audio.currentTime=Math.max(0,out.audio.duration-.03)}delete window.__qaSpeech;delete window.__qaMusic;delete window.__qaTtsMeter;delete window.__qaTtsLoop})()`);
    await post('/api/prefs',{volume:initial.volume,ttsVolume:initial.ttsVolume});await delay(400);
    await js("document.querySelector('[data-panel=chat]').click()");
  }
};
