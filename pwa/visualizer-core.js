export function bandEnergy(data,sampleRate,fftSize,low,high){
  if(!data?.length||!(sampleRate>0)||!(fftSize>0)||!(high>low))return 0;
  const start=Math.max(1,Math.ceil(low*fftSize/sampleRate)),end=Math.min(data.length,Math.floor(high*fftSize/sampleRate)+1);
  if(end<=start)return 0;let sum=0;for(let i=start;i<end;i++)sum+=(data[i]/255)**2;return Math.sqrt(sum/(end-start));
}
export function frequencyBands(data,sampleRate,fftSize){return{bass:bandEnergy(data,sampleRate,fftSize,20,250),mid:bandEnergy(data,sampleRate,fftSize,250,2000),treble:bandEnergy(data,sampleRate,fftSize,2000,12000)}}
export function smoothEnergy(current,target,seconds){const next=current+(target-current)*(1-Math.exp(-Math.max(0,seconds)/(target>current?.045:.2)));return target===0&&next<.001?0:next}

export const PARTICLE_COUNT = 26000;
export function seededRandom(seed = 20261127) {
  let value = seed >>> 0;
  return () => { value = (Math.imul(value, 1664525) + 1013904223) >>> 0; return value / 4294967296; };
}
export function createParticleSeeds(count = PARTICLE_COUNT) {
  const random = seededRandom();
  const seeds = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) {
    seeds[i * 4] = random() * Math.PI * 2;
    seeds[i * 4 + 1] = Math.pow(random(), 1.35);
    seeds[i * 4 + 2] = random();
    seeds[i * 4 + 3] = random();
  }
  return seeds;
}
export function effectBounds(canvasRect, clockRect) {
  const width = Math.max(1, canvasRect.width);
  const height = Math.max(1, canvasRect.height);
  const top = Math.min(height - 1, Math.max(0, (clockRect?.bottom ?? canvasRect.top) - canvasRect.top + 8));
  return {width, height, top, bottom: height, effectHeight: Math.max(1, height - top)};
}


const clamp01 = value => Math.max(0, Math.min(1, value));
const settle = value => Math.abs(value) < .001 ? 0 : value;
// Per-band loudness compression and positive flux: held tones cannot manufacture beats.
// The spring is kicked by real bass onsets, never a wall-clock beat generator.
export class AudioReactiveMotion {
  constructor() {
    this.level = {bass:0,mid:0,treble:0};
    this.previous = {bass:0,mid:0,treble:0};
    this.peak = {bass:.22,mid:.18,treble:.12};
    this.pulse = {bass:0,mid:0,treble:0};
    this.cooldown = {bass:1,mid:1,treble:1};
    this.x=0;this.y=0;this.vx=0;this.vy=0;this.beatCount=0;
  }
  update(raw,seconds,active=true) {
    const dt=Math.min(.1,Math.max(0,Number(seconds)||0));
    const minimum={bass:.12,mid:.10,treble:.065};
    const release={bass:.17,mid:.115,treble:.075};
    let bassHit=0;
    for(const key of ['bass','mid','treble']) {
      const value=active?clamp01(Number(raw[key])||0):0;
      this.peak[key]=Math.max(minimum[key],value,this.peak[key]*Math.exp(-dt/3));
      const target=value>.008?clamp01((value-.008)/(this.peak[key]-.008))**.78:0;
      this.cooldown[key]+=dt;
      const rise=target-this.previous[key];
      const hit=active&&rise>.045&&this.cooldown[key]>.095?clamp01((rise-.025)*3.2):0;
      if(hit){this.cooldown[key]=0;if(key==='bass'){bassHit=hit;this.beatCount++}}
      this.previous[key]=target;
      this.level[key]=settle(this.level[key]+(target-this.level[key])*(1-Math.exp(-dt/(target>this.level[key]?.014:.13))));
      this.pulse[key]=settle(Math.max(hit,this.pulse[key]*Math.exp(-dt/release[key])));
    }
    if(bassHit){this.vx+=Math.sin(this.beatCount*2.39996)*bassHit*90;this.vy-=bassHit*150}
    // Substeps preserve spring behavior at 30/60/120 Hz and after occasional long frames.
    const steps=Math.max(1,Math.ceil(dt*120)),step=dt/steps;
    for(let i=0;i<steps;i++){
      this.vx+=(-210*this.x-19*this.vx)*step;this.vy+=(-210*this.y-19*this.vy)*step;
      this.x+=this.vx*step;this.y+=this.vy*step;
    }
    if(Math.abs(this.x)+Math.abs(this.vx)<.008){this.x=0;this.vx=0}
    if(Math.abs(this.y)+Math.abs(this.vy)<.008){this.y=0;this.vy=0}
    const {bass,mid,treble}=this.level,{bass:kick,mid:body,treble:detail}=this.pulse;
    return {bass,mid,treble,kick,body,detail,beatCount:this.beatCount,
      scale:1+bass*.09+kick*.18,twist:mid*.07+body*.16,
      jitter:treble*1.7+detail*4.3,shakeX:Math.max(-8,Math.min(8,this.x)),shakeY:Math.max(-10,Math.min(10,this.y))};
  }
}
