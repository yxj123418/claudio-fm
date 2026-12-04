import test from 'node:test';
import assert from 'node:assert/strict';
import {EntryBurstLayer} from '../pwa/entry-burst.js';
class Target extends EventTarget {
 constructor(panel){super();this.dataset={panel};this.classes=new Set();this.classList={add:x=>this.classes.add(x),remove:x=>this.classes.delete(x)};this.rect={left:100,top:80,width:36,height:36};this.isConnected=true;}
 querySelector(){return {getBoundingClientRect:()=>this.rect}}
}
function fixture({reduced=false,reserve=async()=>{},ratio=1}={}){
 let now=0,id=0;const frames=new Map(),timers=new Map(),draws=[];
 const host=new EventTarget();host.innerWidth=800;host.innerHeight=600;host.devicePixelRatio=ratio;host.performance={now:()=>now};
 host.requestAnimationFrame=fn=>{frames.set(++id,fn);return id};host.cancelAnimationFrame=id=>frames.delete(id);
 host.setTimeout=fn=>{timers.set(++id,fn);return id};host.clearTimeout=id=>timers.delete(id);
 const media=new EventTarget();media.matches=reduced;host.matchMedia=()=>media;
 const doc=new EventTarget();doc.hidden=false;
 const items=['player','volume','chat','visual','queue','settings'].map(name=>new Target(name));
 const root=new Target();root.querySelectorAll=()=>items;
 const context={setTransform(){},clearRect(){},save(){},restore(){},beginPath(){},stroke(){},fill(){},arc(x,y,r){draws.push({x,y,r,fill:this.fillStyle,stroke:this.strokeStyle})}};
 const canvas={hidden:true,width:0,height:0,getContext:()=>context};
 const layer=new EntryBurstLayer({root,canvas,host,doc,reserve,random:()=>.5});
 return {layer,root,items,canvas,host,doc,media,frames,timers,draws,step(ms){now=ms;const batch=[...frames.values()];frames.clear();for(const fn of batch)fn(now)}};
}
const flush=async()=>{for(let i=0;i<6;i++)await Promise.resolve()};
test('entry burst: mouse entry uses each ring color; focus and repeated entry do not fire',async()=>{
 let reserves=0;const f=fixture({reserve:async()=>reserves++});
 f.items[0].dispatchEvent(new Event('focus'));await flush();assert.equal(reserves,0);
 f.items[0].dispatchEvent(new Event('mouseenter'));await flush();f.step(16);
 assert.equal(reserves,1);assert.equal(f.canvas.hidden,false);assert.ok(f.items[0].classes.has('burst-hit'));
 assert.ok(f.draws.some(x=>x.fill==='#32d583'));assert.ok(f.draws.some(x=>x.stroke==='#32d583'));
 f.items[0].dispatchEvent(new Event('mouseenter'));await flush();assert.equal(reserves,1);
 f.items[1].dispatchEvent(new Event('mouseenter'));await flush();f.step(32);assert.equal(reserves,2);assert.ok(f.draws.some(x=>x.fill==='#5dd9ce'));
 f.root.dispatchEvent(new Event('mouseleave'));f.items[0].dispatchEvent(new Event('mouseenter'));await flush();assert.equal(reserves,3);f.layer.destroy();
});
test('entry burst: waits for native bounds and follows ring coordinates across resize',async()=>{
 let ready;const f=fixture({reserve:()=>new Promise(resolve=>ready=resolve),ratio:3});
 f.items[0].dispatchEvent(new Event('mouseenter'));await flush();assert.equal(f.canvas.hidden,true);
 f.items[0].rect.left=240;ready();await flush();f.step(16);
 assert.equal(f.canvas.width,1600);assert.equal(f.canvas.height,1200);
 assert.ok(f.draws.some(x=>x.x===258&&x.y===98));
 f.draws.length=0;f.items[0].rect.top=200;f.host.innerWidth=900;f.host.dispatchEvent(new Event('resize'));f.step(32);
 assert.equal(f.canvas.width,1800);assert.ok(f.draws.some(x=>x.x===258&&x.y===218));f.layer.destroy();
});
test('entry burst: bounded concurrent particles and no idle animation loop',async()=>{
 const f=fixture();for(const item of f.items){item.dispatchEvent(new Event('mouseenter'));await flush()}
 f.step(16);assert.ok(f.draws.length<=4*21);assert.ok(f.frames.size>0);
 f.step(900);assert.equal(f.frames.size,0);assert.equal(f.canvas.hidden,true);
 f.layer.destroy();assert.equal(f.timers.size,0);
});
test('entry burst: reduced motion, hidden page and destruction cancel effects and late requests',async()=>{
 const r=fixture({reduced:true});r.items[0].dispatchEvent(new Event('mouseenter'));await flush();assert.equal(r.frames.size,0);assert.equal(r.canvas.hidden,true);r.layer.destroy();
 let ready;const f=fixture({reserve:()=>new Promise(resolve=>ready=resolve)});f.items[0].dispatchEvent(new Event('mouseenter'));await flush();
 f.doc.hidden=true;f.doc.dispatchEvent(new Event('visibilitychange'));ready();await flush();assert.equal(f.frames.size,0);assert.equal(f.canvas.hidden,true);
 f.doc.hidden=false;f.root.dispatchEvent(new Event('mouseleave'));f.items[1].dispatchEvent(new Event('mouseenter'));await flush();ready();await flush();f.step(30);
 f.media.matches=true;f.media.dispatchEvent(new Event('change'));assert.equal(f.frames.size,0);assert.equal(f.canvas.hidden,true);
 f.layer.destroy();assert.equal(f.timers.size,0);
});

test('entry burst: touching only the shell never animates the whole plugin',async()=>{const f=fixture();f.root.dispatchEvent(new Event('mouseenter'));await flush();assert.equal(f.root.classes.has('entry-pop'),false);assert.equal(f.canvas.hidden,true);assert.equal(f.frames.size,0);f.layer.destroy()});
