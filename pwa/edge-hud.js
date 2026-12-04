import {PanelHoverController,bindPanelHover} from './panel-hover.js';
import {EntryBurstLayer} from './entry-burst.js';
import {normalizeLyricStyle,applyLyricStyle,bindLyricStyleControls} from './lyric-style.js';
import {frequencyBands} from './visualizer-core.js';
const byId=id=>document.getElementById(id);
const clamp=(v,a,b)=>Math.min(b,Math.max(a,v));
export function spectrumLevels(data,sampleRate,fftSize,count=32){
  if(!data?.length||!Number.isFinite(sampleRate)||sampleRate<=0||!Number.isFinite(fftSize)||fftSize<=0)return Array(count).fill(0);
  const maxHz=Math.min(16000,sampleRate/2),binHz=sampleRate/fftSize;
  return Array.from({length:count},(_,i)=>{
    const low=40*(maxHz/40)**(i/count),high=40*(maxHz/40)**((i+1)/count);
    const start=clamp(Math.floor(low/binHz),0,data.length-1),end=clamp(Math.ceil(high/binHz),start+1,data.length);
    let sum=0;for(let bin=start;bin<end;bin++)sum+=data[bin]/255;
    return clamp(sum/Math.max(1,end-start),0,1);
  });
}
export class EdgeHud {
  constructor({audio,ttsAudio,visualizer,openSettings}){
    this.desktop=window.claudioDesktop;this.dockReady=!this.desktop;this.lyricOrientation='horizontal';
    if(this.desktop)document.body.classList.add('desktop-app');
    this.audio=audio;this.ttsAudio=ttsAudio;this.visualizer=visualizer;this.openSettings=openSettings;this.active='player';this.mode='framed';this.lastFrame=0;this.trackInfo=null;this.prefs={dock:true,frameless:false};
    try{const saved=JSON.parse(localStorage.getItem('claudio:edge-hud')||'{}');for(const key of ['dock','frameless'])if(typeof saved[key]==='boolean')this.prefs[key]=saved[key];this.prefs.lyricStyle=normalizeLyricStyle(saved.lyricStyle);if(Number.isFinite(saved.x)&&Number.isFinite(saved.y)){this.prefs.x=saved.x;this.prefs.y=saved.y}}catch{}
    this.prefs.lyricStyle=normalizeLyricStyle(this.prefs.lyricStyle);
    this.lyricStyleControls=bindLyricStyleControls(this.prefs.lyricStyle,value=>{this.prefs.lyricStyle=value;this.applyDock();this.save()});
    this.buttons=[...document.querySelectorAll('.pill-item')];
    this.entryBurst=new EntryBurstLayer({root:byId('edge-pill'),canvas:byId('burst-canvas'),reserve:()=>this.desktop?.entryBurst()});
    for(const button of this.buttons)button.addEventListener('click',()=>this.open(button.dataset.panel));
    for(const button of document.querySelectorAll('[data-open]'))button.addEventListener('click',()=>this.open(button.dataset.open));
    byId('card-close').addEventListener('click',()=>this.close());
    byId('mini-toast').addEventListener('click',()=>this.open(this.toastTarget||'chat'));
    byId('queue-next').addEventListener('click',()=>byId('btn-next').click());
    byId('visual-photo').disabled=!window.claudioDesktop;byId('visual-photo').addEventListener('click',()=>byId('album-add-files').click());
    byId('visual-immersive').addEventListener('click',()=>this.immersive(true));
    const exit=document.createElement('button');exit.type='button';exit.className='hud-btn immersive-exit';exit.textContent='退出沉浸 · Esc';exit.addEventListener('click',()=>this.immersive(false));document.querySelector('.visual-box').append(exit);
    document.addEventListener('keydown',event=>{if(event.key==='Escape'){if(document.body.classList.contains('immersive'))this.immersive(false);else if(this.active){this.close();event.preventDefault()}}});
    byId('dock-open').addEventListener('click',()=>this.open('visual'));
    byId('dock-style').addEventListener('click',()=>{this.prefs.frameless=!this.prefs.frameless;this.applyDock();this.save()});
    byId('dock-enabled').addEventListener('change',event=>this.setLyricsVisible(event.target.checked));
    byId('lyrics-toggle').addEventListener('click',()=>this.setLyricsVisible(!this.prefs.dock));
    byId('lyrics-orientation').addEventListener('click',()=>this.setLyricsOrientation(this.lyricOrientation==='vertical'?'horizontal':'vertical'));
    byId('dock-orientation').addEventListener('change',event=>this.setLyricsOrientation(event.target.value));
    byId('dock-reset').addEventListener('click',()=>{delete this.prefs.x;delete this.prefs.y;this.desktop?.resetLyrics();this.applyDock();this.save()});
    this.applyDock();if(!this.desktop)this.bindDrag();
    this.lyricObserver=new MutationObserver(()=>this.lyrics());this.lyricObserver.observe(byId('lyrics'),{childList:true,subtree:true,characterData:true});
    this.connectionObserver=new MutationObserver(()=>{byId('metric-settings').textContent=byId('ws-badge').textContent});this.connectionObserver.observe(byId('ws-badge'),{childList:true,characterData:true,subtree:true});
    this.clock();this.clockTimer=setInterval(()=>this.clock(),15000);
    const spectrum=byId('spec-wrap');this.bars=[];
    for(let i=0;i<32;i++){const bar=document.createElement('span');bar.className='spec-bar';bar.dataset.index=String(i);bar.addEventListener('pointerenter',()=>{this.hoverBand=i;byId('spec-tooltip').hidden=false});bar.addEventListener('pointerleave',()=>{this.hoverBand=null;byId('spec-tooltip').hidden=true});spectrum.append(bar);this.bars.push(bar)}
    this.onResize=()=>{this.applyDock();this.visualizer.resize()};window.addEventListener('resize',this.onResize);
    this.frame=now=>{this.frameId=requestAnimationFrame(this.frame);if(document.hidden||now-this.lastFrame<32)return;this.lastFrame=now;this.meters()};this.frameId=requestAnimationFrame(this.frame);
    if(this.desktop){
      const layout=data=>{if(!data)return;document.body.classList.toggle('immersive',Boolean(data.immersive));if(!this.dockReady){this.prefs.dock=data.lyricsVisible!==false;this.dockReady=true;this.applyDock()}this.lyricOrientation=data.lyricsOrientation==='vertical'?'vertical':'horizontal';this.applyLyricControls();document.body.dataset.side=data.side;document.body.dataset.edge=data.edge||'free';document.body.dataset.orientation=data.orientation;for(const [name,key] of [['rail-left','railLeft'],['rail-top','railTop'],['card-left','cardLeft'],['card-top','cardTop'],['card-width','cardWidth'],['card-height','cardHeight']])document.documentElement.style.setProperty('--'+name,(data[key]||0)+'px');requestAnimationFrame(()=>{this.visualizer.resize();this.syncPassthrough?.()})};
      this.desktop.onWidgetLayout(layout);this.desktop.widgetState().then(layout);
      this.desktop.onLyricsVisibility(value=>{this.prefs.dock=value;this.applyDock();this.save()});
      this.desktop.onLyricsAppearance(value=>{this.prefs.lyricStyle=normalizeLyricStyle(value.style);this.prefs.frameless=Boolean(value.frameless);this.lyricStyleControls?.set(this.prefs.lyricStyle);this.applyDock(false);this.save()});
      this.desktop.onLyricsStyle(value=>{this.prefs.frameless=value;this.applyDock();this.save()});
      byId('edge-pill').addEventListener('mouseover',event=>{if(event.target.closest('.pill-item'))this.desktop.hover(true)});
      byId('edge-pill').addEventListener('mouseleave',()=>this.desktop.hover(false));
      // Re-evaluate the current hit target after cards close as well as on movement;
      // invisible reserved pixels must never block the desktop below the widget.
      this.syncPassthrough=event=>{
        if(event)this.lastPointer={x:window.screenX+event.clientX,y:window.screenY+event.clientY};
        if(!this.lastPointer)return;
        const clientX=this.lastPointer.x-window.screenX,clientY=this.lastPointer.y-window.screenY;
        const target=document.elementFromPoint(clientX,clientY);
        const hit={target,clientX,clientY};
        const on=document.body.classList.contains('immersive')||Boolean(this.panelPointer?.contains(hit))||!!target?.closest?.('.edge-pill:not([inert]),.popout-card.open,.mini-toast:not([hidden])');
        this.desktop.passthrough(!on);
      };
      document.addEventListener('mousemove',event=>this.syncPassthrough(event));
      this.close();
    }else this.open('player');
    this.panelHover=new PanelHoverController({open:(name,options)=>this.open(name,options),close:()=>this.close({restoreFocus:false,dismiss:false}),getActive:()=>this.active,enabled:()=>!document.hidden&&!document.body.classList.contains('immersive')});
    this.panelPointer=bindPanelHover({root:byId('edge-pill'),card:byId('popout-card'),controller:this.panelHover});
    const pinChat=()=>this.panelHover.pin('chat');
    byId('chat-input').addEventListener('focus',pinChat);
    byId('chat-input').addEventListener('pointerdown',event=>{if(event.button===0)pinChat()});
  }
  open(name,{focus=true}={}){
    if(!['player','volume','chat','visual','queue','settings'].includes(name))return;
    this.panelHover?.opened(name);
    if(this.active===name&&byId('popout-card').classList.contains('open')){if(focus)this.desktop?.setPanel(name);return}
    this.immersive(false);this.desktop?.setPanel(name,{focus});this.active=name;document.body.dataset.panel=name;
    for(const button of this.buttons){const selected=button.dataset.panel===name;button.classList.toggle('active',selected);button.setAttribute('aria-expanded',String(selected))}
    for(const panel of document.querySelectorAll('.card-panel')){const selected=panel.id==='panel-'+name;panel.classList.toggle('active',selected);panel.hidden=!selected}
    byId('popout-card').classList.add('open');byId('popout-card').inert=false;byId('mini-toast').hidden=true;clearTimeout(this.toastTimer);
    if(name==='settings')this.openSettings?.();
    if(name==='chat'){byId('metric-chat').textContent='对话';byId('chat-log').scrollTop=byId('chat-log').scrollHeight}
    if(name==='visual')requestAnimationFrame(()=>this.visualizer.resize());
  }
  close({restoreFocus=true,dismiss=true}={}){
    this.panelHover?.closed(dismiss);
    this.immersive(false);const closing=this.desktop?.setPanel(null);const button=this.buttons.find(button=>button.dataset.panel===this.active);this.active=null;document.body.dataset.panel='closed';
    closing?.then(()=>{if(!this.active)this.syncPassthrough?.()}).catch(()=>{});
    byId('popout-card').classList.remove('open');byId('popout-card').inert=true;
    for(const item of this.buttons){item.classList.remove('active');item.setAttribute('aria-expanded','false')}
    if(restoreFocus)button?.focus({preventScroll:true});
  }
  toast(tag,text,target){
    if(this.active||this.desktop)return;
    byId('toast-tag').textContent=tag;byId('toast-text').textContent=String(text).slice(0,80);this.toastTarget=target;byId('mini-toast').hidden=false;clearTimeout(this.toastTimer);this.toastTimer=setTimeout(()=>{byId('mini-toast').hidden=true},5000);
  }
  track(track){const previous=this.trackInfo;this.trackInfo=track;this.lyrics();if(previous&&track&&previous.id!==track.id)this.toast('正在播放',track.title,'player')}
  queue(count){byId('metric-queue').textContent=count+'首'}
  message(message,notify){if(!notify||message.role==='user')return;if(this.active!=='chat'){byId('metric-chat').textContent='新回复';this.toast('Claudio',message.text,'chat')}}
  lyrics(){
    const root=byId('lyrics'),current=root.querySelector('.lyric-current'),sub=root.querySelector('.lyric-next,.lyric-note');
    byId('dl-main').textContent=current?.textContent?.trim()||this.trackInfo?.title||'把此刻，交给一首歌';
    byId('dl-sub').textContent=sub?.textContent?.trim()||[this.trackInfo?.artist,byId('lyrics-status').textContent].filter(Boolean).join(' · ')||'播放后自动获取歌词';
    if(current)applyLyricStyle(current,this.prefs.lyricStyle);
    byId('lyric-style-preview').textContent=byId('dl-main').textContent;applyLyricStyle(byId('lyric-style-preview'),this.prefs.lyricStyle,{sized:true});
    this.desktop?.updateLyrics({current:byId('dl-main').textContent,next:byId('dl-sub').textContent});
  }
  clock(){const now=new Date(),options={timeZone:'Asia/Shanghai'};const time=now.toLocaleTimeString('en-GB',{...options,hour:'2-digit',minute:'2-digit',hourCycle:'h23'});byId('mb-clock').textContent=byId('hud-clock').textContent=time;byId('clock-weekday').textContent=now.toLocaleDateString('zh-CN',{...options,weekday:'long'});byId('clock-date').textContent=now.toLocaleDateString('zh-CN',{...options,year:'numeric',month:'long',day:'numeric'})}
  meters(){
    const audio=this.audio,analyser=this.visualizer.analyser,context=this.visualizer.context;
    const playing=!audio.paused&&!audio.ended&&audio.readyState>=2&&context?.state==='running'&&!!analyser;
    if(analyser&&this.frequencyData?.length!==analyser.frequencyBinCount)this.frequencyData=new Uint8Array(analyser.frequencyBinCount);
    if(playing)analyser.getByteFrequencyData(this.frequencyData);else this.frequencyData?.fill(0);
    const levels=playing?spectrumLevels(this.frequencyData,context.sampleRate,analyser.fftSize):Array(32).fill(0),bands=playing?frequencyBands(this.frequencyData,context.sampleRate,analyser.fftSize):{bass:0,mid:0,treble:0};
    this.bars.forEach((bar,i)=>{bar.style.height=(2+levels[i]*58)+'px';bar.dataset.level=levels[i].toFixed(3)});
    byId('spec-wrap').dataset.active=String(playing);byId('spec-meta').textContent=playing?'32 频段 · 实时 FFT':'32 频段 · 等待音乐';
    const progress=Number.isFinite(audio.duration)&&audio.duration>0?clamp(audio.currentTime/audio.duration,0,1):0,percent=Math.round(progress*100),bass=Math.round(clamp(bands.bass,0,1)*100);
    byId('ring-play').style.strokeDashoffset=String(100.53*(1-progress));byId('metric-player').textContent=percent+'%';byId('bar-track').style.width=percent+'%';byId('val-track').textContent=percent+'%';byId('bar-bass').style.width=bass+'%';byId('val-bass').textContent=bass+'%';byId('val-vol').textContent=Math.round(Number(byId('vol-slider').value)*100)+'%';
    const speaking=!this.ttsAudio.paused&&!this.ttsAudio.ended;this.buttons.find(button=>button.dataset.panel==='chat').classList.toggle('speaking',speaking);byId('dj-state').textContent=speaking?'正在说话':'私人电台';
    for(const [i,bar]of [...document.querySelectorAll('.dock-eq i')].entries())bar.style.height=(3+18*clamp([bands.bass,bands.mid,bands.treble][i],0,1))+'px';
    if(this.desktop&&(!this.lastDockFrame||performance.now()-this.lastDockFrame>80)){this.lastDockFrame=performance.now();this.desktop.updateLyrics({levels:[bands.bass,bands.mid,bands.treble]})}
    if(this.hoverBand!==undefined&&this.hoverBand!==null){const hz=40*(Math.min(16000,context?.sampleRate/2||16000)/40)**(this.hoverBand/32);byId('spec-tooltip').textContent=(hz>=1000?(hz/1000).toFixed(1)+' kHz':Math.round(hz)+' Hz')+' · '+Math.round(levels[this.hoverBand]*100)+'%'}
  }
  immersive(on){
    if(on&&!document.body.classList.contains('immersive'))this.open('visual');
    if(on)this.panelHover?.cancel();
    document.body.classList.toggle('immersive',on);
    this.desktop?.setImmersive(on).then(()=>this.visualizer.resize()).catch(()=>document.body.classList.remove('immersive'));
    requestAnimationFrame(()=>this.visualizer.resize());
  }
  save(){try{localStorage.setItem('claudio:edge-hud',JSON.stringify(this.prefs))}catch{}}
  setLyricsVisible(visible){this.prefs.dock=Boolean(visible);this.desktop?.updateLyrics({visible:this.prefs.dock});this.applyDock();this.save()}
  setLyricsOrientation(orientation){if(!['horizontal','vertical'].includes(orientation))return;this.lyricOrientation=orientation;this.desktop?.updateLyrics({orientation});this.applyLyricControls()}
  applyLyricControls(){byId('lyrics-toggle').textContent=this.prefs.dock?'隐藏桌面歌词':'显示桌面歌词';byId('lyrics-toggle').setAttribute('aria-pressed',String(this.prefs.dock));byId('lyrics-orientation').textContent='歌词：'+(this.lyricOrientation==='vertical'?'竖向':'横向')+' ⇄';byId('dock-orientation').value=this.lyricOrientation;byId('lyrics-orientation').disabled=!this.desktop;byId('dock-orientation').disabled=!this.desktop}
  applyDock(notifyNative=true){this.applyLyricControls();applyLyricStyle(byId('dl-main'),this.prefs.lyricStyle,{sized:true});applyLyricStyle(byId('lyrics').querySelector('.lyric-current'),this.prefs.lyricStyle);if(notifyNative)this.desktop?.updateLyrics({frameless:this.prefs.frameless,style:this.prefs.lyricStyle});const dock=byId('desk-lyric');dock.hidden=!this.prefs.dock;dock.classList.toggle('frameless',this.prefs.frameless);byId('dock-style').textContent=this.prefs.frameless?'磨砂':'无框';byId('dock-enabled').checked=this.prefs.dock;
    if(Number.isFinite(this.prefs.x)&&Number.isFinite(this.prefs.y)){const width=dock.offsetWidth||Math.min(470,innerWidth-28),height=dock.offsetHeight||66;dock.style.left=clamp(this.prefs.x,6,Math.max(6,innerWidth-width-6))+'px';dock.style.top=clamp(this.prefs.y,42,Math.max(42,innerHeight-height-22))+'px';dock.style.bottom='auto';dock.style.transform='none'}else{dock.style.left='';dock.style.top='';dock.style.bottom='';dock.style.transform=''}
  }
  bindDrag(){const dock=byId('desk-lyric');let drag=null;
    dock.addEventListener('pointerdown',event=>{if(event.button!==0||event.target.closest('button'))return;const rect=dock.getBoundingClientRect();drag={id:event.pointerId,x:event.clientX-rect.left,y:event.clientY-rect.top};dock.setPointerCapture(event.pointerId);dock.classList.add('dragging');event.preventDefault()});
    dock.addEventListener('pointermove',event=>{if(!drag||event.pointerId!==drag.id)return;this.prefs.x=event.clientX-drag.x;this.prefs.y=event.clientY-drag.y;this.applyDock()});
    const end=()=>{if(!drag)return;drag=null;dock.classList.remove('dragging');this.save()};dock.addEventListener('pointerup',end);dock.addEventListener('pointercancel',end);dock.addEventListener('lostpointercapture',end);
  }
}
