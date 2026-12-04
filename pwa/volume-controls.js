// Shared control behavior; callers choose their own range (master 0–1, TTS 0–3).
export function createVolumeController({initial=.75,max=1,onChange=()=>{},onSave=()=>{}}={}) {
  const limit=Number.isFinite(max)&&max>0?max:1;
  const clamp=value=>Math.round(Math.max(0,Math.min(limit,value))*100)/100;
  let value=Number.isFinite(initial)?clamp(initial):.75,lastAudible=value>0?value:.75;
  function set(next,{save=true}={}) {
    if(!Number.isFinite(next))return value;
    next=clamp(next);if(next===value)return value;
    value=next;if(value>0)lastAudible=value;
    onChange(value);if(save)onSave(value);return value;
  }
  return {get value(){return value},set,sync:next=>set(next,{save:false}),adjust:delta=>Number.isFinite(delta)?set(value+delta):value,toggleMute:()=>set(value>0?0:lastAudible)};
}
export function volumeActionForEvent(event) {
  if(!event.ctrlKey||!event.altKey||event.shiftKey||event.metaKey||event.isComposing||event.getModifierState?.('AltGraph'))return null;
  return {ArrowUp:'volume-up',ArrowDown:'volume-down',m:'volume-mute'}[event.key?.length===1?event.key.toLowerCase():event.key]||null;
}
