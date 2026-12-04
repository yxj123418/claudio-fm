import {applyLyricStyle} from './lyric-style.js';
import {bindLyricGestures} from './lyric-gesture.js';
const api=window.claudioLyrics;
const byId=id=>document.getElementById(id);
const measurement=document.createElement('canvas').getContext('2d');
let queued=false,resizing=false,lastFit='',lastStyle='',lastCurrent='',lastOrientation='',lastScale=0;
function scheduleFit(){
 if(queued||resizing||!api)return;queued=true;
 requestAnimationFrame(()=>{queued=false;if(resizing)return;
  const current=byId('desktop-lyric-current'),next=byId('desktop-lyric-next'),lines=document.querySelector('.lyric-lines'),style=getComputedStyle(current),vertical=lastOrientation==='vertical';
  measurement.font=style.font||`${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
  const natural=measurement.measureText(current.textContent).width;
  const chrome=innerWidth-lines.clientWidth;
  let required;
  if(vertical){
    const probe=current.cloneNode(true);probe.removeAttribute('id');probe.setAttribute('aria-hidden','true');
    Object.assign(probe.style,{position:'absolute',visibility:'hidden',pointerEvents:'none',width:'auto',height:'auto',maxHeight:'none',maxWidth:'none',inlineSize:'max-content',blockSize:'max-content',whiteSpace:'nowrap',writingMode:'vertical-rl'});
    lines.append(probe);const naturalHeight=probe.getBoundingClientRect().height;probe.remove();
    required={width:Math.ceil(current.scrollWidth+next.scrollWidth+innerWidth-lines.clientWidth+12),height:Math.ceil(naturalHeight+innerHeight-lines.clientHeight+12)};
  }else required={width:Math.ceil(natural+chrome+16),height:Math.ceil(current.scrollHeight+next.scrollHeight+32)};
  const key=JSON.stringify(required);if(key===lastFit)return;lastFit=key;api.fit(required).catch(()=>{});
 });
}
function render(state){
 if(!state)return;
 byId('lyrics-settings').setAttribute('aria-expanded',String(Boolean(state.settingsOpen)));
 const orientation=state.orientation==='vertical'?'vertical':'horizontal';
 if(lastOrientation!==orientation){lastOrientation=orientation;document.body.dataset.orientation=orientation;lastFit='';scheduleFit()}
 const direction=byId('lyrics-direction'),label=orientation==='vertical'?'切换为横向歌词':'切换为竖向歌词';direction.textContent=orientation==='vertical'?'横排':'竖排';direction.title=label;direction.setAttribute('aria-label',label);
 const current=byId('desktop-lyric-current'),serialized=JSON.stringify(state.style);
 const scale=typeof state.textScale==='number'&&Number.isFinite(state.textScale)?Math.max(.25,Math.min(8,state.textScale)):1;
 if(lastCurrent!==state.current||lastStyle!==serialized||lastScale!==scale){
  current.textContent=state.current;applyLyricStyle(current,state.style,{sized:true,scale});
  byId('desktop-lyric-next').style.fontSize=(10*scale)+'px';document.body.dataset.lyricScale=String(scale);
  lastCurrent=state.current;lastStyle=serialized;lastScale=scale;lastFit='';scheduleFit();
 }
 if(byId('desktop-lyric-next').textContent!==state.next){byId('desktop-lyric-next').textContent=state.next;scheduleFit()}
 byId('lyrics-widget').classList.toggle('frameless',state.frameless);byId('lyrics-style').textContent=state.frameless?'磨砂':'无框';
 [...document.querySelectorAll('.lyric-eq i')].forEach((bar,i)=>bar.style.height=(3+18*(state.levels?.[i]||0))+'px');
}
api?.onUpdate(render);api?.state().then(render);
byId('lyrics-settings').addEventListener('click',()=>api?.action('settings'));
byId('lyrics-direction').addEventListener('click',()=>api?.action('orientation'));
byId('lyrics-style').addEventListener('click',()=>api?.action('style'));
byId('lyrics-close').addEventListener('click',()=>api?.action('close'));
byId('lyrics-open').addEventListener('click',()=>api?.action('visual'));
new ResizeObserver(scheduleFit).observe(document.querySelector('.lyric-lines'));
const handle=byId('lyrics-resize');
if(api)bindLyricGestures({root:byId('lyrics-widget'),resizeHandle:handle,api,onBusy:busy=>{resizing=busy;if(!busy){lastFit='';scheduleFit()}}});
handle.addEventListener('dblclick',()=>api?.action('reset-size'));
