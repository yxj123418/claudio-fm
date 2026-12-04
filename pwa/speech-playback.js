import {StreamingAudioSource} from './streaming-audio.js';

// Own a single speech attempt through decoding, playback and bounded recovery.
// Cancelling a turn is not a playback failure and must never advance its queue.
export class SpeechPlayback {
  constructor(audio,{source=new StreamingAudioSource(audio),unlock=async()=>{},onBlocked=()=>{},timeoutMs=35000}={}) {
    this.audio=audio;this.source=source;this.unlock=unlock;this.onBlocked=onBlocked;this.timeoutMs=timeoutMs;this.current=null;
  }
  stop() {
    const session=this.current;this.current=null;
    session?.cleanup?.();this.source.stop();this.audio.pause();
  }
  play(url,{onEnded=()=>{},onError=()=>{}}={}) {
    this.stop();
    const session={url,onEnded,onError,attempt:0,retried:false,blocked:false,offset:0};
    this.current=session;
    return this.attempt(session,false);
  }
  resume() {
    if(this.current?.blocked){this.current.blocked=false;return this.attempt(this.current,this.current.retried)}
    return Promise.resolve();
  }
  async attempt(session,native) {
    if(this.current!==session)return;
    session.cleanup?.();const attempt=++session.attempt;
    const active=()=>this.current===session&&session.attempt===attempt;
    let timer;
    const clearTimer=()=>clearTimeout(timer);
    const ended=()=>{if(active())this.complete(session)};
    const error=()=>{if(active()&&this.audio.error)this.fail(session,attempt,new Error('语音解码或播放失败'))};
    const playing=()=>{if(active())clearTimer()};
    const metadata=()=>{if(active()&&session.offset>0)try{this.audio.currentTime=session.offset}catch{}};
    session.cleanup=()=>{clearTimer();for(const [name,fn]of [['ended',ended],['error',error],['playing',playing],['loadedmetadata',metadata]])this.audio.removeEventListener(name,fn)};
    for(const [name,fn]of [['ended',ended],['error',error],['playing',playing],['loadedmetadata',metadata]])this.audio.addEventListener(name,fn);
    this.source.onError=error=>{if(active())this.fail(session,attempt,error)};
    timer=setTimeout(()=>{if(active())this.fail(session,attempt,new Error('语音开始播放超时'))},this.timeoutMs);
    try {
      this.audio.pause();this.audio.currentTime=0;
      await this.source.open(session.url,{native});if(!active())return;
      await this.unlock();if(!active())return;
      await this.audio.play();
    } catch(error) {if(active())return this.fail(session,attempt,error)}
  }
  fail(session,attempt,error) {
    if(this.current!==session||session.attempt!==attempt)return;
    session.cleanup?.();session.attempt++;
    if(error?.name==='NotAllowedError') {
      session.blocked=true;this.onBlocked();return;
    }
    if(!session.retried) {
      session.retried=true;session.offset=Math.max(0,Number(this.audio.currentTime)||0);
      // Reopen the SAME capability via Chromium's native decoder. No second synthesis.
      return this.attempt(session,true);
    }
    this.complete(session,error);
  }
  complete(session,error) {
    if(this.current!==session)return;
    this.current=null;session.cleanup?.();this.source.stop();this.audio.pause();
    if(error)session.onError(error);else session.onEnded();
  }
}
