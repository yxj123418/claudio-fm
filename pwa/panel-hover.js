const PANELS=new Set(['player','volume','chat','visual','queue','settings']);
// A small grace period lets the pointer cross the rail/card gap without flicker.
export class PanelHoverController {
 constructor({open,close,getActive,enabled=()=>true,openDelay=80,closeDelay=180,setTimer=(fn,ms)=>setTimeout(fn,ms),clearTimer=id=>clearTimeout(id)}){
  Object.assign(this,{open,close,getActive,enabled,openDelay,closeDelay,setTimer,clearTimer});this.openTimer=null;this.closeTimer=null;this.pending=null;this.hovered=null;this.dismissed=null;this.inside=false;this.held=false;this.pinned=null;this.destroyed=false;
 }
 cancelOpen(){if(this.openTimer!==null)this.clearTimer(this.openTimer);this.openTimer=null;this.pending=null}
 cancelClose(){if(this.closeTimer!==null)this.clearTimer(this.closeTimer);this.closeTimer=null}
 cancel(){this.cancelOpen();this.cancelClose()}
 isPinned(){return this.pinned!==null&&this.pinned===this.getActive()}
 // Editing survives pointer release and window blur; only explicit navigation clears it.
 pin(name=this.getActive()){if(this.destroyed||!PANELS.has(name)||this.getActive()!==name)return;this.pinned=name;this.cancel()}
 enter(name){
  if(this.destroyed||!this.enabled()||!PANELS.has(name))return;
  this.inside=true;this.hovered=name;this.cancelClose();
  if(this.held||this.isPinned()){this.cancelOpen();return}
  if(this.dismissed&&this.dismissed!==name)this.dismissed=null;
  if(this.dismissed===name||this.getActive()===name){this.cancelOpen();return}
  if(this.pending===name)return;this.cancelOpen();this.pending=name;
  this.openTimer=this.setTimer(()=>{this.openTimer=null;this.pending=null;if(!this.destroyed&&!this.isPinned()&&this.enabled()&&this.inside&&this.hovered===name)this.open(name,{focus:false})},this.openDelay);
 }
 keep(){if(this.destroyed)return;this.inside=true;this.hovered=null;this.cancel()}
 leave(){
  this.inside=false;this.hovered=null;this.dismissed=null;this.cancelOpen();
  if(this.destroyed||this.held||this.isPinned()||!this.enabled()||!this.getActive()||this.closeTimer!==null)return;
  this.closeTimer=this.setTimer(()=>{this.closeTimer=null;if(!this.destroyed&&!this.inside&&!this.held&&!this.isPinned()&&this.enabled())this.close()},this.closeDelay);
 }
 hold(value){this.held=Boolean(value);if(this.held)this.cancel();else if(!this.inside)this.leave()}
 opened(name=this.getActive()){this.cancel();this.dismissed=null;if(this.pinned!==name)this.pinned=null}
 closed(dismiss=false){this.cancel();this.pinned=null;if(dismiss)this.dismissed=this.hovered||this.getActive()}
 destroy(){this.destroyed=true;this.cancel()}
}
const within=(x,y,r)=>x>=r.left&&x<=r.right&&y>=r.top&&y<=r.bottom;
export function inPanelBridge(x,y,rail,card){
 if(![x,y,rail?.left,rail?.right,rail?.top,rail?.bottom,card?.left,card?.right,card?.top,card?.bottom].every(Number.isFinite))return false;
 let gap;
 if(rail.right<=card.left)gap={left:rail.right,right:card.left,top:Math.max(rail.top,card.top),bottom:Math.min(rail.bottom,card.bottom)};
 else if(card.right<=rail.left)gap={left:card.right,right:rail.left,top:Math.max(rail.top,card.top),bottom:Math.min(rail.bottom,card.bottom)};
 else if(rail.bottom<=card.top)gap={left:Math.max(rail.left,card.left),right:Math.min(rail.right,card.right),top:rail.bottom,bottom:card.top};
 else if(card.bottom<=rail.top)gap={left:Math.max(rail.left,card.left),right:Math.min(rail.right,card.right),top:card.bottom,bottom:rail.top};
 return Boolean(gap&&gap.left<=gap.right&&gap.top<=gap.bottom&&within(x,y,gap));
}
export function bindPanelHover({root,card,controller,documentTarget=document,windowTarget=window}){
 const listeners=[];let lastPointer=null;
 const listen=(target,type,fn)=>{target.addEventListener(type,fn);listeners.push(()=>target.removeEventListener(type,fn))};
 const contains=event=>Boolean(root.contains(event.target)||(card.classList.contains('open')&&(card.contains(event.target)||inPanelBridge(event.clientX,event.clientY,root.getBoundingClientRect(),card.getBoundingClientRect()))));
 const move=event=>{
  if(event.pointerType==='touch')return;lastPointer=event;
  if(root.inert)return controller.leave();
  const entry=event.target?.closest?.('.pill-item');
  if(entry&&root.contains(entry))controller.enter(entry.dataset.panel);
  else if(contains(event))controller.keep();else controller.leave();
 };
 for(const button of root.querySelectorAll('.pill-item'))listen(button,'pointerenter',move);
 listen(card,'pointerenter',move);listen(documentTarget,'pointermove',move);
 // Transparent native windows may forward mouse movement before pointer events resume.
 listen(documentTarget,'mousemove',move);
 listen(documentTarget,'mouseleave',()=>controller.leave());
 listen(documentTarget,'pointerdown',event=>{if(event.pointerType!=='touch'&&contains(event))controller.hold(true)});
 const release=()=>{controller.hold(false);if(lastPointer)move({pointerType:lastPointer.pointerType,clientX:lastPointer.clientX,clientY:lastPointer.clientY,target:documentTarget.elementFromPoint(lastPointer.clientX,lastPointer.clientY)||documentTarget})};
 listen(documentTarget,'pointerup',release);listen(documentTarget,'pointercancel',release);listen(windowTarget,'blur',()=>controller.hold(false));
 listen(documentTarget,'visibilitychange',()=>{if(documentTarget.hidden)controller.cancel()});
 listen(windowTarget,'pagehide',()=>controller.destroy());
 return {contains,destroy(){for(const off of listeners)off();controller.destroy()}};
}
