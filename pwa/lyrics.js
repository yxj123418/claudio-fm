import {parseLrc} from './lyrics-core.js';
import {lyricCue} from './stage-scene.js';
export class LyricsView {
  constructor(audio,element){
    this.audio=audio;this.element=element;this.rows=[];this.index=-2;this.track=null;
    this.label=document.getElementById('lyrics-status');this.retry=document.getElementById('lyrics-retry');
    this.retry?.addEventListener('click',()=>this.load(this.track,this.duration,{refresh:true}));
    audio.addEventListener('timeupdate',()=>this.update());audio.addEventListener('seeked',()=>this.update());
    audio.addEventListener('loadedmetadata',()=>{if(this.track?.source==='local'&&Number.isFinite(audio.duration))this.load(this.track,audio.duration)});
  }
  status(state,label,retry=false){this.element.dataset.state=state;if(this.label)this.label.textContent=label;if(this.retry){this.retry.hidden=!retry;this.retry.disabled=state==='loading'}}
  message(text,note=''){this.element.replaceChildren();const main=document.createElement('div');main.className='lyric-current';main.textContent=text;const meta=document.createElement('div');meta.className='lyric-note';meta.textContent=note;this.element.append(main,meta)}
  async load(track,duration,{refresh=false}={}){
    this.controller?.abort();const controller=this.controller=new AbortController();this.track=track;this.duration=duration;this.rows=[];this.index=-2;
    if(!track?.url){this.status('idle','自动匹配');this.message('把此刻，交给一首歌','播放后自动获取歌词，无需下载');return}
    this.status('loading','正在自动查找');this.message('正在寻找这首歌的歌词','按歌名、歌手与录音时长匹配');
    try{
      const q=new URLSearchParams({id:track.id});if(Number.isFinite(duration)&&duration>0)q.set('duration',duration);if(refresh)q.set('refresh','1');
      const response=await fetch('/api/lyrics?'+q,{signal:controller.signal});if(!response.ok)throw new Error('lyrics unavailable');
      const data=await response.json();if(controller!==this.controller||data.trackId&&data.trackId!==track.id)return;
      if(data.instrumental){this.status('instrumental',data.sourceLabel||'纯音乐');this.message('纯音乐 · 此刻无需言语','没有歌词，让音符陪你听');return}
      this.rows=parseLrc(data.syncedLyrics||'');
      if(this.rows.length){this.status('synced',(data.sourceLabel||'在线')+' · 逐行同步');this.update(true);return}
      if(data.plainLyrics){this.status('plain',(data.sourceLabel||'在线')+' · 完整歌词');this.element.replaceChildren();const plain=document.createElement('div');plain.className='lyrics-plain';plain.textContent=data.plainLyrics;this.element.append(plain);return}
      if(data.status==='unavailable'){this.status('unavailable','连接暂不可用',true);this.message('歌词服务暂时没有回应','音乐继续播放，可以点“重试歌词”')}
      else{this.status('not_found','已自动查找',true);this.message('暂未收录这首歌的歌词','无需下载 · 不会套用其他版本的歌词')}
    }catch(error){if(controller===this.controller&&error.name!=='AbortError'){this.status('unavailable','连接暂不可用',true);this.message('歌词连接暂时中断','音乐继续播放，可以重试')}}
  }
  update(force=false){
    if(!this.rows.length)return;
    const cue=lyricCue(this.rows,this.audio.currentTime,this.duration||this.audio.duration);
    this.element.style.setProperty('--line-progress',(cue.progress*100).toFixed(2)+'%');
    if(!force&&cue.index===this.index)return;
    this.index=cue.index;this.element.replaceChildren();
    this.element.dataset.enter=String(!force&&cue.index>=0);
    const current=Math.max(0,cue.index);
    this.element.style.setProperty('--line-scale',String(Math.max(.68,Math.min(1,32/Math.max(1,Array.from(this.rows[current]?.text||'').length)))));
    for(const [position,className]of [[current-1,'lyric-prev'],[current,'lyric-current'],[current+1,'lyric-next']]){
      const row=document.createElement('div');row.className='stage-row '+className;
      row.textContent=this.rows[position]?.text||' ';row.dataset.text=row.textContent;
      this.element.append(row);
    }
  }
}
