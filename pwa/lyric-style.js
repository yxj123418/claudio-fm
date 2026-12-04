// Shared by the main HUD, transparent lyric window, and the native IPC boundary.
export const DEFAULT_LYRIC_STYLE=Object.freeze({mode:'solid',color:'#ffffff',gradientStart:'#67e8f9',gradientEnd:'#c4b5fd',angle:90,strokeColor:'#10131b',strokeWidth:0.5,shadow:true,fontSize:14,autoWidth:true});
export const LYRIC_PRESETS=Object.freeze([
 {id:'classic',name:'经典白',style:{...DEFAULT_LYRIC_STYLE}},
 {id:'aurora',name:'极光青紫',style:{...DEFAULT_LYRIC_STYLE,mode:'gradient',fontSize:18}},
 {id:'sunset',name:'落日橘粉',style:{...DEFAULT_LYRIC_STYLE,mode:'gradient',gradientStart:'#ffd166',gradientEnd:'#ff758f',strokeColor:'#43152d',fontSize:18}},
 {id:'mint',name:'薄荷流光',style:{...DEFAULT_LYRIC_STYLE,mode:'gradient',gradientStart:'#5eead4',gradientEnd:'#bef264',strokeColor:'#12342f',fontSize:18}},
 {id:'gold',name:'暖金',style:{...DEFAULT_LYRIC_STYLE,mode:'gradient',gradientStart:'#fff4bf',gradientEnd:'#f5a524',strokeColor:'#452b0b',fontSize:18}},
 {id:'ink',name:'黑字白边',style:{...DEFAULT_LYRIC_STYLE,color:'#172033',strokeColor:'#ffffff',strokeWidth:0.75,fontSize:18}}
]);
const color=(value,fallback)=>typeof value==='string'&&/^#[0-9a-f]{6}$/i.test(value)?value.toLowerCase():fallback;
const number=(value,fallback,min,max,step=1)=>typeof value==='number'&&Number.isFinite(value)?Math.round(Math.max(min,Math.min(max,value))/step)*step:fallback;
export function normalizeLyricStyle(input){
 const v=input&&typeof input==='object'&&!Array.isArray(input)?input:{},d=DEFAULT_LYRIC_STYLE;
 return {mode:v.mode==='gradient'?'gradient':'solid',color:color(v.color,d.color),gradientStart:color(v.gradientStart,d.gradientStart),gradientEnd:color(v.gradientEnd,d.gradientEnd),angle:number(v.angle,d.angle,0,360),strokeColor:color(v.strokeColor,d.strokeColor),strokeWidth:number(v.strokeWidth,d.strokeWidth,0,1.5,.25),shadow:typeof v.shadow==='boolean'?v.shadow:d.shadow,fontSize:number(v.fontSize,d.fontSize,12,24),autoWidth:typeof v.autoWidth==='boolean'?v.autoWidth:d.autoWidth};
}
export function applyLyricStyle(element,input,{sized=false,scale=1}={}){
 if(!element)return;
 const value=normalizeLyricStyle(input);
 const textScale=typeof scale==='number'&&Number.isFinite(scale)?Math.max(.25,Math.min(8,scale)):1;
 const text=element.textContent;let fill=element.querySelector(':scope > .lyric-fill');
 if(!fill){fill=element.ownerDocument.createElement('span');fill.className='lyric-fill';fill.textContent=text;element.replaceChildren(fill)}
 element.dataset.lyricText=text;
 element.classList.add('lyric-custom');element.classList.toggle('lyric-custom-sized',sized);element.dataset.lyricMode=value.mode;
 for(const [key,content] of Object.entries({'lyric-color':value.color,'lyric-gradient-start':value.gradientStart,'lyric-gradient-end':value.gradientEnd,'lyric-gradient-angle':value.angle+'deg','lyric-stroke-color':value.strokeColor,'lyric-stroke-width':value.strokeWidth+'px','lyric-font-size':(value.fontSize*textScale)+'px','lyric-shadow':value.shadow?'drop-shadow(0 1px 2px #0009)':'none'}))element.style.setProperty('--'+key,content);
}
export function bindLyricStyleControls(initial,onChange){
 const get=id=>document.getElementById(id);let current=normalizeLyricStyle(initial);
 const fields={mode:'lyric-color-mode',color:'lyric-solid-color',gradientStart:'lyric-gradient-start',gradientEnd:'lyric-gradient-end',angle:'lyric-gradient-angle',strokeColor:'lyric-stroke-color',strokeWidth:'lyric-stroke-width',shadow:'lyric-shadow',fontSize:'lyric-font-size',autoWidth:'lyric-auto-width'};
 const presetHost=get('lyric-style-presets');if(!presetHost)return;
 for(const preset of LYRIC_PRESETS){const button=document.createElement('button');button.type='button';button.className='lyric-preset';button.textContent=preset.name;button.dataset.lyricPreset=preset.id;button.style.setProperty('--swatch-a',preset.style.mode==='gradient'?preset.style.gradientStart:preset.style.color);button.style.setProperty('--swatch-b',preset.style.mode==='gradient'?preset.style.gradientEnd:preset.style.color);button.addEventListener('click',()=>set(preset.style,true));presetHost.append(button)}
 function render(){
  for(const [key,id]of Object.entries(fields)){const element=get(id);if(['shadow','autoWidth'].includes(key))element.checked=current[key];else element.value=current[key]}
  get('lyric-solid-fields').hidden=current.mode!=='solid';get('lyric-gradient-fields').hidden=current.mode!=='gradient';
  get('lyric-angle-value').textContent=current.angle+'°';get('lyric-stroke-value').textContent=current.strokeWidth===0?'无描边':current.strokeWidth+' px';get('lyric-size-value').textContent=current.fontSize+' px';
  for(const key of ['color','gradientStart','gradientEnd','strokeColor'])get(fields[key]+'-value').textContent=current[key].toUpperCase();
  for(const button of presetHost.children){const preset=LYRIC_PRESETS.find(p=>p.id===button.dataset.lyricPreset);button.setAttribute('aria-pressed',String(JSON.stringify(normalizeLyricStyle(preset.style))===JSON.stringify(current)))}
  applyLyricStyle(get('lyric-style-preview'),current,{sized:true});
 }
 function set(value,notify){current=normalizeLyricStyle(value);render();if(notify)onChange(current)}
 for(const [key,id]of Object.entries(fields))get(id).addEventListener('input',event=>set({...current,[key]:['shadow','autoWidth'].includes(key)?event.target.checked:['angle','strokeWidth','fontSize'].includes(key)?Number(event.target.value):event.target.value},true));
 get('lyric-style-reset').addEventListener('click',()=>set(DEFAULT_LYRIC_STYLE,true));render();
 // Both editors use the same controls and normalization; external sync never writes back.
 return {set:value=>{const next=normalizeLyricStyle(value);if(JSON.stringify(next)!==JSON.stringify(current))set(next,false)}};
}
