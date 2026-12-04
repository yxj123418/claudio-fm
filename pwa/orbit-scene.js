// Warp ribbon geometry / logarithmic spectrum adapted from threejs-visualisers.
// Copyright (c) 2026 Francisco Estanqueiro, ISC. See THIRD-PARTY-NOTICES.md.
// Claudio: WebGL 1 backend, photo-safe framing, bounded geometry, no demo signal.
import {seededRandom} from './visualizer-core.js';
export const RING_COUNT = 24;
export const RING_SEGMENTS = 128;
export const STREAK_COUNT = 1800;
export const TUNNEL_DEPTH = 26;
export class SpectrumHistory {
  constructor(bars = RING_SEGMENTS / 2) {this.levels = new Float32Array(bars); this.key = ''; this.ranges = [];}
  update(freq, sampleRate, dt, active) {
    const key = `${freq?.length || 0}@${sampleRate}`;
    if (key !== this.key) {
      this.key = key; this.ranges = [];
      const bins = freq?.length || 0, top = Math.min(12000, sampleRate / 2);
      for (let i=0;i<this.levels.length;i++) {
        const lo=30*(top/30)**(i/this.levels.length), hi=30*(top/30)**((i+1)/this.levels.length);
        const start=Math.max(1,Math.min(bins-1,Math.floor(lo/(sampleRate/2)*bins)));
        this.ranges.push([start,Math.min(bins,Math.max(start+1,Math.ceil(hi/(sampleRate/2)*bins)))]);
      }
    }
    for (let i=0;i<this.levels.length;i++) {
      let peak=0; if(active&&freq?.length)for(let b=this.ranges[i][0];b<this.ranges[i][1];b++)peak=Math.max(peak,freq[b]/255);
      const old=this.levels[i], value=old+(peak-old)*(1-Math.exp(-Math.min(.1,Math.max(0,dt))/(peak>old?.025:.18)));
      this.levels[i]=value<.001?0:value;
    }
    return this.levels;
  }
}
// Mirrored spectrum ribbon, as in Warp; each vertex retains edge/level for GPU glow.
export function stampRing(positions, levels, bass=0) {
  for(let i=0;i<=RING_SEGMENTS;i++) {
    const n=i%RING_SEGMENTS, half=RING_SEGMENTS/2;
    const level=levels[n<half?n:RING_SEGMENTS-1-n]||0;
    const angle=n/RING_SEGMENTS*Math.PI*2+Math.PI/2;
    const radius=2.45-level*.40+bass*.16;
    for(let edge=0;edge<2;edge++)positions.set([Math.cos(angle)*radius,Math.sin(angle)*radius,0,edge*2-1,level],(i*2+edge)*5);
  }
  return positions;
}
export function createStreaks() {
  const random=seededRandom(20261128), seeds=new Float32Array(STREAK_COUNT*4);
  for(let i=0;i<STREAK_COUNT;i++){const a=random()*Math.PI*2,r=3+random()*13;seeds.set([Math.cos(a)*r,Math.sin(a)*r,-random()*TUNNEL_DEPTH,random()],i*4)}
  return seeds;
}
export function sceneProjection(width,height) {
  const aspect=Math.max(.1,width/Math.max(1,height)), fit=Math.min(1,aspect)*.94;
  return [2.08/aspect*fit,2.08*fit];
}
export function photoSize(width,height) {
  const aspect=Math.max(.1,Math.min(10,width/Math.max(1,height)));
  return aspect>1?[1.72,1.72/aspect]:[1.72*aspect,1.72];
}
export function renderScale(width,height,dpr=1) {
  // Keep a 4K display from creating a 30-megapixel postprocessing workload.
  return Math.min(Math.max(1,dpr),1.75,Math.sqrt(2300000/Math.max(1,width*height)));
}
