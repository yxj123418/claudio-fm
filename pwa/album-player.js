// Changes the texture of the ONE existing renderer; never creates another effect.
export class AlbumPlayer {
  constructor(audio,visualizer){this.audio=audio;this.visualizer=visualizer;this.state={options:{},items:[]};this.index=0;this.elapsed=0;this.busy=false;this.onUpdate=()=>this.load();window.addEventListener('claudio-album-updated',this.onUpdate);this.load();this.timer=setInterval(()=>this.tick(),1000)}
  async load(){const revision=this.revision=(this.revision||0)+1;try{const response=await fetch('/api/album');if(!response.ok)return;const state=await response.json();if(revision!==this.revision)return;this.state=state;this.items=this.state.items.filter(i=>i.available);this.index=Math.max(0,this.items.findIndex(i=>i.id===this.state.options.selectedId));this.elapsed=0;await this.show()}catch{/* keep current texture on transient failure */}}
  async show(){const item=this.state.options.enabled?this.items?.[this.index]:null;this.busy=true;try{await this.visualizer.setPhoto(item?.url||null,item?.id||'built-in')}finally{this.busy=false}}
  async tick(){const o=this.state.options;if(this.busy||!o.enabled||!o.cycle||o.paused||this.audio.paused||document.hidden||matchMedia('(prefers-reduced-motion: reduce)').matches||this.items?.length<2)return;if(++this.elapsed<o.intervalSec)return;this.elapsed=0;
    if(o.mode==='shuffle'){const step=1+Math.floor(Math.random()*(this.items.length-1));this.index=(this.index+step)%this.items.length}else this.index=(this.index+1)%this.items.length;await this.show();
  }
  destroy(){clearInterval(this.timer);window.removeEventListener('claudio-album-updated',this.onUpdate)}
}
