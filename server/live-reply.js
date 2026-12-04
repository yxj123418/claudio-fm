import crypto from 'node:crypto';
import {state} from './state.js';
import {streamHub} from './ws.js';
import {createSpeechStream} from './tts-stream.js';
import {speechText} from './agent-protocol.js';
import {currentTrace} from './perf.js';

// A draft is ephemeral until validated. Its stable ID prevents WS/HTTP duplicates.
export function createLiveReply({valid=()=>true,speech=true,musicPending=false}={}){
  const id=crypto.randomUUID(),historyRevision=state.getHistoryRevision(),trace=currentTrace();
  const active=()=>valid()&&state.getHistoryRevision()===historyRevision;
  let text='',spoken='',message=null,finished=false;const parts=[];
  const audio=phrase=>{
    if(!speech||!active()||!phrase||state.getPrefs().quietRadio)return;
    const index=parts.length;
    const url=createSpeechStream(phrase,{trace,valid:active,onCached:cached=>{parts[index]=cached;if(message&&active()){message=state.attachMessageAudioParts(id,parts);if(message)streamHub.broadcast('chat_message',message)}},onError:error=>{if(active())streamHub.broadcast('service_error',{message:error})},onWarning:warning=>{if(active())streamHub.broadcast('service_warning',{message:warning})}});
    if(url){trace?.mark('t_first_speech',performance.now()-trace.start);parts.push(url);streamHub.broadcast('chat_speech',{id:id+':'+index,messageId:id,audioUrl:url,text:phrase,traceId:trace?.id,segue:'talkover',queued:true})}
  };
  const update=(value,done=false)=>{
    if(finished||!active())return;const next=speechText(value);if(musicPending&&/(?:无法|不能|没法).{0,6}(?:搜|找|播放)|(?:已|已经)(?:经)?(?:播放|找到|搜到|切换)|搜不到/.test(next))return;if(next===text)return;text=next;
    trace?.mark('t_first_text',performance.now()-trace.start);
    streamHub.broadcast('chat_delta',{id,role:'dj',text,historyRevision,traceId:trace?.id});
    if(!spoken){const sentence=text.match(/^.{4,}?[。！？!?](?:[”’」』])?/u)?.[0];if(sentence){spoken=sentence;audio(sentence)}}
  };
  return {id,update,get result(){return {message,audioUrl:parts[0]||null,speech:null,traceId:trace?.id,speeches:parts.map((audioUrl,index)=>({id:id+':'+index,messageId:id,audioUrl,traceId:trace?.id,segue:'talkover',queued:true}))}},finish(value,reason){
    if(finished||!active())return;if(musicPending&&/(?:无法|不能|没法).{0,6}(?:搜|找|播放)|(?:已|已经)(?:经)?(?:播放|找到|搜到|切换)|搜不到/.test(value))value='正在按你的要求找歌，核实后接着放。';update(value,true);finished=true;
    const remaining=text.startsWith(spoken)?text.slice(spoken.length).trim():spoken?'':text;
    audio(remaining);message=state.addMessage({id,role:'dj',text,reason,audioUrl:parts[0]||null,audioParts:parts});streamHub.broadcast('chat_message',message);
  }};
}
