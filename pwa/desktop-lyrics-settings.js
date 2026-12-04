import {bindLyricStyleControls,applyLyricStyle} from './lyric-style.js';
const api=window.claudioLyrics,byId=id=>document.getElementById(id);
let controls,pending=null,saving=false,latest;
function render(state){
 if(!state)return;latest=state;
 if(saving)return;
 if(!controls)controls=bindLyricStyleControls(state.style,style=>commit({style}));else controls.set(state.style);
 const preview=byId('lyric-style-preview');if(preview.textContent!==state.current){preview.textContent=state.current;applyLyricStyle(preview,state.style,{sized:true})}
 byId('lyric-settings-orientation').value=state.orientation;
 byId('lyric-settings-frameless').value=state.frameless?'frameless':'framed';
}
async function commit(patch){
 pending={...pending,...patch};if(saving)return;saving=true;
 byId('lyric-settings-status').textContent='正在应用并保存…';
 try{
  while(pending){const value=pending;pending=null;latest=await api.configure(value);if(!latest)throw Error('配置未应用')}
  byId('lyric-settings-status').textContent='已生效 · 自动保存到本机';
 }catch{pending=null;byId('lyric-settings-status').textContent='保存失败，请重试';}
 finally{saving=false;render(latest)}
}
function close(){if(!saving)api?.action('settings-close')}
api?.onUpdate(render);api?.state().then(render);
byId('lyric-settings-orientation').addEventListener('change',event=>commit({orientation:event.target.value}));
byId('lyric-settings-frameless').addEventListener('change',event=>commit({frameless:event.target.value==='frameless'}));
byId('lyric-settings-close').addEventListener('click',close);byId('lyric-settings-done').addEventListener('click',close);
document.addEventListener('keydown',event=>{if(event.key==='Escape'){event.preventDefault();close()}});
