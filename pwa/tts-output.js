// A separate speech gain path in the music player's existing AudioContext.
// MediaElement.volume still gates master mute instantly; it cannot amplify above 1.
export function createTtsGainPath(context, source) {
  const gain = context.createGain();
  const compressor = context.createDynamicsCompressor();
  // No makeup gain at this threshold: ordinary speech is unchanged; only
  // boosted peaks above digital full scale are compressed. This is not AGC.
  compressor.threshold.value = 0;
  compressor.knee.value = 0;
  compressor.ratio.value = 20;
  compressor.attack.value = 0.003;
  compressor.release.value = 0.12;
  try {
    gain.connect(compressor);
    compressor.connect(context.destination);
    source.connect(gain);
  } catch (error) {
    gain.disconnect();compressor.disconnect();throw error;
  }
  return {gain, compressor};
}
const bounded = (value, maximum, fallback) => Number.isFinite(value) ? Math.max(0, Math.min(maximum, value)) : fallback;

export class TtsOutput {
  constructor(audio, {unlockContext, onStateChange = () => {}} = {}) {
    this.audio=audio;this.unlockContext=unlockContext;this.onStateChange=onStateChange;
    this.master=.75;this.level=1;this.state='pending';this.destroyed=false;
  }
  setVolume(master, level) {
    this.master=bounded(master,1,this.master);this.level=bounded(level,3,this.level);
    if(this.destroyed)return;
    if(this.gain && this.appliedLevel!==this.level) {
      const param=this.gain.gain,now=this.context.currentTime;
      if(param.cancelAndHoldAtTime)param.cancelAndHoldAtTime(now);else param.cancelScheduledValues(now);
      param.setTargetAtTime(this.level,now,.015);this.appliedLevel=this.level;
    }
    // Degrade to attenuation, never pretend an unsupported native volume is >1.
    // Zero speech/master level gates immediately, without waiting for the ramp.
    this.audio.volume=this.master*(this.level===0?0:this.gain?1:Math.min(1,this.level));
  }
  unlock() {
    if(this.destroyed)return Promise.resolve(false);
    if(this.unlocking)return this.unlocking;
    this.unlocking=this.connect().finally(()=>{this.unlocking=null});
    return this.unlocking;
  }
  async connect() {
    try {
      const context=await this.unlockContext?.();
      if(this.destroyed)return false;
      if(!context || context.state==='closed')throw new Error('Audio context unavailable');
      this.context=context;
      if(!this.gain) {
        this.source ||= context.createMediaElementSource(this.audio);
        // A previous failed connection may have installed a direct fallback.
        this.source.disconnect();
        const path=createTtsGainPath(context,this.source);
        this.gain=path.gain;this.compressor=path.compressor;
        this.gain.gain.value=this.level;this.appliedLevel=this.level;
      }
      this.setVolume(this.master,this.level);this.setState('ready');return true;
    } catch {
      if(this.destroyed)return false;
      // After createMediaElementSource, native playback is rerouted. Reconnect
      // it directly if graph construction fails rather than leaving it silent.
      if(this.source&&!this.gain) {
        this.source.disconnect();this.source.connect(this.context.destination);
      }
      this.setVolume(this.master,this.level);this.setState('unavailable');return false;
    }
  }
  setState(state) {if(this.state!==state){this.state=state;this.onStateChange(state)}}
  destroy() {
    this.destroyed=true;
    for(const node of [this.source,this.gain,this.compressor])node?.disconnect();
    // The shared context belongs to the visualizer, not to this speech channel.
  }
}
