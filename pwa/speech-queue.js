// One media element, ordered sentence segments. A queued intro cannot truncate a first sentence.
export class SpeechQueue {
  constructor(play){this.play=play;this.pending=[];this.active=null}
  push(item){this.pending.push(item);this.next()}
  next(){if(this.active||!this.pending.length)return;this.active=this.pending.shift();this.play(this.active)}
  finish(id){if(id!==undefined&&this.active?.id!==id)return;this.active=null;this.next()}
  clear(){this.pending=[];this.active=null}
}
