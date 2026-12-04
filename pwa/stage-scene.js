// Original Claudio scene math. No upstream renderer or assets are included.
import {seededRandom, effectBounds} from './visualizer-core.js';
export const PARTICLE_COUNT = 6500;
export const TRAIL_COUNT = 38;
export const TRAIL_SEGMENTS = 24;
export function createStageParticles(count=PARTICLE_COUNT) {
  const random=seededRandom(490128), points=new Float32Array(count*4);
  for(let i=0;i<count;i++)points.set([random(),random(),random(),random()],i*4);
  return points;
}
// Thin perspective ribbons extend from the distant vanishing point past the camera.
// Each vertex keeps a seeded path and progress: no geometry allocations per frame.
export function createStageTrails() {
  const vertices=[],random=seededRandom(529116);
  for(let i=0;i<TRAIL_COUNT;i++){
    const angle=random(),radius=.6+random()*.4;
    for(let j=0;j<TRAIL_SEGMENTS;j++){
      const a=j/TRAIL_SEGMENTS,b=(j+1)/TRAIL_SEGMENTS;
      for(const [t,side]of [[a,-1],[b,-1],[a,1],[a,1],[b,-1],[b,1]])vertices.push(angle,radius,t,side);
    }
  }
  return new Float32Array(vertices);
}
export function stageLayout(width,height) {
  const w=Math.max(1,width),h=Math.max(1,height),aspect=w/h,wide=w>=680&&aspect>1.35;
  const projection=[2.15/aspect,2.15],backdropDepth=-11;
  return {wide,aspect,projection,photoCenter:[Math.min(.18,aspect*.09),.50],
    photoExtent:Math.min(2.65,aspect*2.8),photoDepth:-.65,backdropDepth,
    backdropSize:[aspect*(8.5-backdropDepth)/2.15*1.18,(8.5-backdropDepth)/2.15*1.18],
    lyricDepth:.55,foregroundDepth:4.45,
    particles:Math.min(2400,Math.max(240,Math.round(w*h/600)))};
}
export function coverUv(width,height,aspect) {
  const imageAspect=Math.max(.01,width/Math.max(1,height));
  return imageAspect>aspect?[aspect/imageAspect,1]:[1,imageAspect/aspect];
}
// Both text layers live in world space. Only the readable middle layer is fitted;
// the low-opacity foreground is deliberately larger and may leave the frame.
export function lyricStageLayers(rect,layout) {
  const fit=Math.min(1,.82/Math.max(.001,rect[2]),.22/Math.max(.001,rect[3]));
  const size=[rect[2]*fit,rect[3]*fit];
  const at=(x,y,z)=>[x*(8.5-z)/layout.projection[0],y*(8.5-z)/layout.projection[1],z];
  return [
    {rect:[0,.30,...size],plane:[...at(0,.30,layout.lyricDepth),-.10],roll:-.018,alpha:1,layer:0},
    {rect:[-.09,-.69,...size],plane:[...at(-.09,-.69,layout.foregroundDepth),-.13],roll:-.012,alpha:.27,layer:1},
  ];
}
export function photoSize(width,height,extent=2.05) {
  const aspect=Math.max(.1,Math.min(10,width/Math.max(1,height)));
  return aspect>1?[extent,extent/aspect]:[extent*aspect,extent];
}
export function renderScale(width,height,dpr=1) {
  return Math.min(Math.max(1,dpr),1.75,Math.sqrt(2300000/Math.max(1,width*height)));
}
export function stageCamera(d,phase=0,reduced=false) {
  if(reduced)return {yaw:0,pitch:0,zoom:1};
  const energy=d.bass+d.mid+d.treble;
  return {yaw:Math.sin(phase*.13)*.024*Math.min(1,energy)+d.shakeX*.0015,
    pitch:Math.cos(phase*.11)*.012*Math.min(1,energy)+d.shakeY*.0007,
    zoom:1+d.kick*.065+d.bass*.014};
}
// Only line timestamps are available: this is a line sweep, never invented word timing.
export function lyricCue(rows,time,duration=0) {
  let lo=0,hi=rows.length-1,index=-1;
  while(lo<=hi){const m=(lo+hi)>>1;if(rows[m].time<=time){index=m;lo=m+1}else hi=m-1}
  if(index<0)return {index,progress:0};
  let next=index+1;while(next<rows.length&&rows[next].time<=rows[index].time)next++;
  const end=rows[next]?.time||(duration>rows[index].time?duration:rows[index].time+6);
  return {index,progress:Math.max(0,Math.min(1,(time-rows[index].time)/Math.max(.1,end-rows[index].time)))};
}

// Fullscreen shares one uninterrupted viewport; the compact card keeps its clock inset.
export function stageBounds(rect,clock,fullscreen=false) {
  return fullscreen?{width:Math.max(1,rect.width),height:Math.max(1,rect.height),top:0,bottom:Math.max(1,rect.height),effectHeight:Math.max(1,rect.height)}:effectBounds(rect,clock);
}
// Bounded, event-driven interaction. Idle silence never creates synthetic audio beats.
export class StagePointerMotion {
  constructor(){this.x=0;this.y=0;this.tx=0;this.ty=0;this.strength=0;this.inside=false;this.bursts=[];this.uniforms=new Float32Array(16);this.moving=false;}
  move(x,y){if(!Number.isFinite(x)||!Number.isFinite(y))return;this.tx=Math.max(-1,Math.min(1,x));this.ty=Math.max(-1,Math.min(1,y));this.inside=true;}
  leave(){this.inside=false;}
  burst(x,y){this.move(x,y);if(this.bursts.length===4)this.bursts.shift();this.bursts.push({x:this.tx,y:this.ty,age:0});}
  reset(){this.x=this.y=this.tx=this.ty=this.strength=0;this.inside=false;this.bursts.length=0;this.uniforms.fill(0);this.moving=false;}
  update(seconds,reduced=false){
    if(reduced){this.reset();return this;}
    const dt=Math.min(.1,Math.max(0,Number(seconds)||0)),k=1-Math.exp(-dt*12);
    const x=this.inside?this.tx:0,y=this.inside?this.ty:0,strength=this.inside?1:0;
    this.x+=(x-this.x)*k;this.y+=(y-this.y)*k;this.strength+=(strength-this.strength)*k;
    if(Math.abs(x-this.x)+Math.abs(y-this.y)+Math.abs(strength-this.strength)<.002){this.x=x;this.y=y;this.strength=strength;}
    for(let i=this.bursts.length-1;i>=0;i--){this.bursts[i].age+=dt;if(this.bursts[i].age>=1.15)this.bursts.splice(i,1);}
    this.uniforms.fill(0);for(let i=0;i<this.bursts.length;i++){const b=this.bursts[i];this.uniforms.set([b.x,b.y,b.age,1],i*4);}
    this.moving=this.bursts.length>0||Math.abs(x-this.x)+Math.abs(y-this.y)+Math.abs(strength-this.strength)>0;
    return this;
  }
}
