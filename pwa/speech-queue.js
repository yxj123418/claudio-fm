// One media element, ordered sentence segments. A queued intro cannot truncate a first sentence.
// Segments are prefetched: while segment N is playing, N+1..N+window-1 are already
// requested, so the gap between sentences is bounded by playback, not by synthesis.
export class SpeechQueue {
  constructor(play,{prefetch:window=2,warm=null}={}){
    this.play=play;this.pending=[];this.active=null;
    // `warm` (optional) lets the caller start fetching a segment without playing it,
    // e.g. opening an HTTP cache entry. It must be idempotent per item.
    this.warm=typeof warm==='function'?warm:null;
    this.window=Math.max(1,Number(window)||1);
    this.warmed=new Set();
  }
  _warmFrom(start){
    if(!this.warm)return;
    for(let i=start;i<Math.min(this.pending.length,start+this.window);i++){
      const item=this.pending[i];
      const key=item?.id??item?.audioUrl;
      if(!item||key===undefined||this.warmed.has(key))continue;
      this.warmed.add(key);
      try{this.warm(item)}catch{}
    }
  }
  push(item){this.pending.push(item);this._warmFrom(Math.max(0,this.pending.length-this.window));this.next()}
  next(){
    if(this.active||!this.pending.length)return;
    this.active=this.pending.shift();
    // Keep the window full ahead of the item that is about to play.
    this._warmFrom(0);
    this.play(this.active);
  }
  finish(id){if(id!==undefined&&this.active?.id!==id)return;this.active=null;this.next()}
  clear(){this.pending=[];this.active=null;this.warmed.clear()}
}
