// Mouse-only HUD feedback, adapted from the user's claudio_edge_hud.html.
// Animation is bounded and event-driven; it never supplies fake audio motion.
const COLORS={player:'#32d583',volume:'#5dd9ce',chat:'#f5b942',visual:'#58a6ff',queue:'#a78bfa',settings:'#cbd5e1'};
export class EntryBurstLayer {
  constructor({root,canvas,reserve=async()=>{},host=window,doc=document,random=Math.random}){
    Object.assign(this,{root,canvas,reserve,host,doc,random});
    this.ctx=canvas?.getContext('2d');this.bursts=[];this.timers=new Map();this.listeners=[];this.generation=0;
    this.media=host.matchMedia('(prefers-reduced-motion: reduce)');
    // Keep the shell and its hit region fixed; only actual entry rings animate.
    this.listen(root,'mouseleave',()=>{this.last=null});
    for(const item of root.querySelectorAll('.pill-item'))this.listen(item,'mouseenter',()=>{
      if(!this.allowed()||this.last===item)return;
      this.last=item;void this.trigger(item);
    });
    this.listen(host,'resize',()=>this.resize());
    this.listen(doc,'visibilitychange',()=>{if(doc.hidden)this.clear()});
    this.listen(host,'pagehide',()=>this.clear());
    this.listen(this.media,'change',()=>{if(this.media.matches)this.clear()});
    this.resize();
  }
  listen(target,event,fn){target.addEventListener(event,fn);this.listeners.push(()=>target.removeEventListener(event,fn))}
  allowed(){return !this.destroyed&&this.ctx&&!this.media.matches&&!this.doc.hidden&&!this.root.inert}
  pop(item,name,duration){
    const previous=this.timers.get(item);if(previous)this.host.clearTimeout(previous.id);
    item.classList.remove(name);void item.offsetWidth;item.classList.add(name);
    const id=this.host.setTimeout(()=>{item.classList.remove(name);this.timers.delete(item)},duration);
    this.timers.set(item,{id,name});
  }
  resize(){
    if(!this.ctx)return;const dpr=Math.min(this.host.devicePixelRatio||1,2);
    this.canvas.width=Math.round(this.host.innerWidth*dpr);this.canvas.height=Math.round(this.host.innerHeight*dpr);
    this.ctx.setTransform(dpr,0,0,dpr,0,0);
  }
  async trigger(item){
    const generation=this.generation;
    // Reserve native transparent margins before measuring: resizing a window can
    // change client coordinates, but must not move its visible rail on screen.
    try{await this.reserve()}catch{return}
    if(!this.allowed()||generation!==this.generation||!item.isConnected)return;
    this.pop(item,'burst-hit',440);
    const color=this.host.getComputedStyle?.(item).color||COLORS[item.dataset.panel]||'#cbd5e1';
    const particles=Array.from({length:20},(_,i)=>{
      const angle=Math.PI*2*i/20+(this.random()-.5)*.28;
      return {angle,speed:1.9+this.random()*2.8,size:1.4+this.random()*1.9,decay:.028+this.random()*.02,color:this.random()>.75?'#ffffff':color};
    });
    this.bursts.push({item,color,particles,start:this.host.performance.now()});
    if(this.bursts.length>4)this.bursts.shift();
    this.canvas.hidden=false;
    if(!this.frameId)this.frameId=this.host.requestAnimationFrame(now=>this.render(now));
  }
  render(now){
    this.frameId=0;if(!this.allowed()){this.clear();return}
    const c=this.ctx;c.clearRect(0,0,this.host.innerWidth,this.host.innerHeight);
    this.bursts=this.bursts.filter(b=>now-b.start<650&&b.item.isConnected);
    for(const burst of this.bursts){
      const r=(burst.item.querySelector('.ring-wrap')||burst.item).getBoundingClientRect();
      const x=r.left+r.width/2,y=r.top+r.height/2,steps=Math.max(0,(now-burst.start)*.06);
      const alpha=.72*Math.pow(.88,steps),radius=46-30*Math.pow(.84,steps);
      if(alpha>=.02){c.save();c.globalAlpha=alpha;c.strokeStyle=burst.color;c.lineWidth=1.4;c.beginPath();c.arc(x,y,radius,0,Math.PI*2);c.stroke();c.restore()}
      for(const p of burst.particles){
        const a=.95-p.decay*steps;if(a<=0)continue;
        const distance=14+p.speed*(1-Math.pow(.92,steps))/.08;
        c.save();c.globalAlpha=a;c.fillStyle=p.color;c.beginPath();c.arc(x+Math.cos(p.angle)*distance,y+Math.sin(p.angle)*distance,p.size,0,Math.PI*2);c.fill();c.restore();
      }
    }
    if(this.bursts.length)this.frameId=this.host.requestAnimationFrame(time=>this.render(time));
    else this.canvas.hidden=true;
  }
  clear(){
    this.generation++;this.last=null;this.bursts=[];
    if(this.frameId)this.host.cancelAnimationFrame(this.frameId);this.frameId=0;
    for(const [item,{id,name}] of this.timers){this.host.clearTimeout(id);item.classList.remove(name)}this.timers.clear();
    this.ctx?.clearRect(0,0,this.host.innerWidth,this.host.innerHeight);if(this.canvas)this.canvas.hidden=true;
  }
  destroy(){this.destroyed=true;this.clear();for(const off of this.listeners)off();this.listeners=[]}
}
