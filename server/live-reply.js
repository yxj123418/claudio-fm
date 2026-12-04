import crypto from 'node:crypto';
import {state} from './state.js';
import {streamHub} from './ws.js';
import {createSpeechStream} from './tts-stream.js';
import {speechText} from './agent-protocol.js';
import {currentTrace} from './perf.js';

// A draft is ephemeral until validated. Its stable ID prevents WS/HTTP duplicates.
// Speech is dispatched per finished segment while the draft grows, so the first
// sentence alone decides when audio starts and later segments are already being
// synthesised while earlier ones play (the client prefetches queued parts).
const SENTENCE_END=/[。！？!?]/u,CLAUSE_END=/[，,、；;：:]/u,FIRST_MIN=4,FIRST_MAX=34,NEXT_MAX=150;
function takeSegment(rest){
  if(rest.length<=FIRST_MAX)return rest;
  for(let i=Math.min(FIRST_MAX,rest.length);i>FIRST_MIN-1;i--)if(SENTENCE_END.test(rest[i-1]))return rest.slice(0,i);
  for(let i=Math.min(FIRST_MAX,rest.length);i>FIRST_MIN-1;i--)if(CLAUSE_END.test(rest[i-1]))return rest.slice(0,i);
  return rest.slice(0,FIRST_MAX);
}
export function createLiveReply({valid=()=>true,speech=true,musicPending=false}={}){
  const id=crypto.randomUUID(),historyRevision=state.getHistoryRevision(),trace=currentTrace();
  const active=()=>valid()&&state.getHistoryRevision()===historyRevision;
  let text='',spoken='',message=null,finished=false;const parts=[],dispatched=new Set();
  const audio=phrase=>{
    if(!speech||!active()||!phrase||state.getPrefs().quietRadio)return;
    const key=phrase.trim();if(!key||dispatched.has(key))return;dispatched.add(key);
    const index=parts.length;
    const url=createSpeechStream(phrase,{trace,valid:active,onCached:cached=>{parts[index]=cached;if(message&&active()){message=state.attachMessageAudioParts(id,parts);if(message)streamHub.broadcast('chat_message',message)}},onError:error=>{if(active())streamHub.broadcast('service_error',{message:error})},onWarning:warning=>{if(active())streamHub.broadcast('service_warning',{message:warning})}});
    if(url){trace?.mark('t_first_speech',performance.now()-trace.start);parts.push(url);streamHub.broadcast('chat_speech',{id:id+':'+index,messageId:id,audioUrl:url,text:phrase,traceId:trace?.id,segue:'talkover',queued:true})}
  };
  // Speak the leading sentences as they become complete, then hand the whole
  // remainder over at finish. Concatenating every dispatched phrase reproduces the
  // final text exactly (the transcript and the spoken audio never diverge), while
  // the first short sentence still lets audio start long before the draft ends.
  const flush=final=>{
    let rest=text.startsWith(spoken)?text.slice(spoken.length):text;
    if(final){
      // One segment for the whole tail: no fragment is lost to a length cap.
      if(rest.trim()){audio(rest);spoken+=rest;}
      return;
    }
    // Only complete sentences are spoken early; a growing tail is left alone.
    let consumed='';
    const pattern=/^[\s\S]*?[。！？!?]/u;
    let pendingRest=rest;
    while(pendingRest.length>=FIRST_MIN){
      const match=pendingRest.match(pattern);
      if(!match)break;
      const sentence=match[0];
      // Keep the very long first sentence short so audio starts sooner.
      const piece=sentence.length>FIRST_MAX?takeSegment(sentence):sentence;
      audio(piece);consumed+=piece;
      pendingRest=pendingRest.slice(piece.length);
      if(piece.length<sentence.length)break;
      if(consumed.length>=NEXT_MAX)break;
    }
    if(consumed){spoken+=consumed;}
  };
  const update=(value,done=false)=>{
    if(finished||!active())return;const next=speechText(value);if(musicPending&&/(?:无法|不能|没法).{0,6}(?:搜|找|播放)|(?:已|已经)(?:经)?(?:播放|找到|搜到|切换)|搜不到/.test(next))return;if(next===text)return;text=next;
    trace?.mark('t_first_text',performance.now()-trace.start);
    streamHub.broadcast('chat_delta',{id,role:'dj',text,historyRevision,traceId:trace?.id});
    flush(done);
  };
  return {id,update,get result(){return {message,audioUrl:parts[0]||null,speech:null,traceId:trace?.id,speeches:parts.map((audioUrl,index)=>({id:id+':'+index,messageId:id,audioUrl,traceId:trace?.id,segue:'talkover',queued:true}))}},finish(value,reason){
    if(finished||!active())return;if(musicPending&&/(?:无法|不能|没法).{0,6}(?:搜|找|播放)|(?:已|已经)(?:经)?(?:播放|找到|搜到|切换)|搜不到/.test(value))value='正在按你的要求找歌，核实后接着放。';update(value,true);finished=true;
    flush(true);
    message=state.addMessage({id,role:'dj',text,reason,audioUrl:parts[0]||null,audioParts:parts});streamHub.broadcast('chat_message',message);
  }};
}
