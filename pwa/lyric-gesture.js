// One pointer owns either moving or resizing; buttons keep their ordinary clicks.
export function bindLyricGestures({root,resizeHandle,api,onBusy=()=>{},windowTarget=window,documentTarget=document}){
 let active=null;
 function finish(event,cancel=false){
  if(!active||(event&&event.pointerId!==active.pointerId))return;
  const current=active;active=null;
  api.gesture({phase:'end',pointerId:current.pointerId,cancel});
  try{if(root.hasPointerCapture(current.pointerId))root.releasePointerCapture(current.pointerId)}catch{}
  root.classList.remove('is-dragging','is-resizing');onBusy(false);
 }
 function down(event){
  if(active||event.button!==0||event.isPrimary===false)return;
  const target=event.target,kind=resizeHandle.contains(target)?'resize':target.closest('button,a,input,select,textarea,[role="button"],.lyric-tools')?null:'move';
  if(!kind)return;
  event.preventDefault();active={pointerId:event.pointerId,kind};
  try{root.setPointerCapture(event.pointerId)}catch{active=null;return}
  root.classList.add(kind==='resize'?'is-resizing':'is-dragging');onBusy(true);
  api.gesture({phase:'start',pointerId:event.pointerId,kind});
 }
 const move=event=>{if(!active||event.pointerId!==active.pointerId)return;event.preventDefault();api.gesture({phase:'move',pointerId:active.pointerId})};
 const up=event=>finish(event),cancel=event=>finish(event,true),blur=()=>finish(null,true),visibility=()=>{if(documentTarget.hidden)blur()};
 root.addEventListener('pointerdown',down);root.addEventListener('pointermove',move);root.addEventListener('pointerup',up);root.addEventListener('pointercancel',cancel);root.addEventListener('lostpointercapture',cancel);
 windowTarget.addEventListener('blur',blur);documentTarget.addEventListener('visibilitychange',visibility);
 return ()=>{blur();root.removeEventListener('pointerdown',down);root.removeEventListener('pointermove',move);root.removeEventListener('pointerup',up);root.removeEventListener('pointercancel',cancel);root.removeEventListener('lostpointercapture',cancel);windowTarget.removeEventListener('blur',blur);documentTarget.removeEventListener('visibilitychange',visibility)};
}
