import crypto from 'node:crypto';
import {createAgent} from './agent.js';
import {pruneRadioQueue} from './radio-continuation.js';
import {filterAndDiversifyTracks} from './music-diversity.js';
import {memoryLearning} from './memory-learning.js';
import {createLiveReply} from './live-reply.js';
import {currentTrace,markElapsed} from './perf.js';
import {onboarding} from './onboarding.js';
import {matchesRequestedTrack,matchesArtist,matchesMusicConstraints} from './track-match.js';
import {state} from './state.js';
import {assembleAgentContext} from './context.js';
import {tools} from './tools/index.js';
import {synthesizeSpeech,createSpeechStream} from './tts.js';
import {streamHub} from './ws.js';
import {searchTracks,getSongUrl} from './adapters/ncm.js';
import {excludePlayed} from './music-discovery.js';
import {pushToSpeaker} from './adapters/upnp.js';
import {createRadioIntro,hasPreparedRadioIntro} from './radio-intro.js';
let prefetchPromise=null,nextPromise=null,refillPromise=null,intentRevision=0,playbackInteractionRevision=0;
const broadcast=(...args)=>streamHub.broadcast(...args);
function publishPrefs(patch){const prefs=state.updatePrefs(patch);broadcast('prefs_updated',{prefs});return prefs;}
async function runTool(name,args,ctx={}){return tools.run(name,args,{activate:activateTrack,onInteraction:()=>playbackInteractionRevision++,...ctx});}
export function editPlaybackQueue(args){return runTool('manage_queue',args);}
export const intentRouter=createAgent({store:state,registry:tools,context:assembleAgentContext,reply:createLiveReply,broadcast,nextTrack:fastNextInQueue});
const silentReply=()=>({update(){},finish(){},result:{}});
const backgroundAgent=createAgent({store:state,registry:tools,context:assembleAgentContext,reply:silentReply,broadcast});
function interactionGuard(revision){let playback=state.getPlaybackRevision(),interaction=playbackInteractionRevision,queue=state.getQueueRevision(),paused=state.getPrefs().playbackPaused;return {valid:()=>revision===intentRevision,playbackValid:()=>revision===intentRevision&&playback===state.getPlaybackRevision()&&interaction===playbackInteractionRevision&&queue===state.getQueueRevision()&&paused===state.getPrefs().playbackPaused,onInteraction:()=>playbackInteractionRevision++,onCommitted:()=>{playback=state.getPlaybackRevision();interaction=playbackInteractionRevision;queue=state.getQueueRevision();paused=state.getPrefs().playbackPaused;},activate:activateTrack};}
export async function handleChatIntent(inputText,{triggerSource='api/chat'}={}){
 const text=String(inputText||'').trim();
 if(state.getOnboarding().status==='in_progress')return triggerSource==='api/chat'?onboarding.handleTurn(text):{route:'onboarding_paused'};
 const revision=++intentRevision,guard=interactionGuard(revision);
 const message=text?state.addMessage({role:'user',text}):null;if(message)broadcast('chat_message',message);
 broadcast('chat_status',{message:'正在处理…'});
 const result=await intentRouter.handle(text,{message,...guard,automatic:triggerSource!=='api/chat'});
 if(message&&triggerSource==='api/chat'&&result.intent!=='CONTROL'&&result.intent!=='ACCEPT_SUGGESTION')memoryLearning.enqueue(message,{epoch:state.getMemoryEpoch()});
 return result;
}
export async function refillRadioQueue(){
 if(state.isQueueRefillBlocked()||state.getPrefs().autoDj===false||state.getQueue().length>1)return [];
 if(refillPromise)return refillPromise;
 const before=new Set(state.getQueue().map(t=>t.id)),revision=intentRevision,guard=interactionGuard(revision);
 refillPromise=(async()=>{
  const result=await backgroundAgent.handle('按当前环境与会话风格续播，选择新的跨歌手曲目，不重播旧列表。',{...guard,onInteraction:()=>{},automatic:true});
  const added=state.getQueue().filter(t=>!before.has(t.id));
  if(!added.length&&guard.valid())broadcast('service_error',{message:result.error?.message||'本次续播没有取得新曲目，请稍后重试。'});
  console.info('[RADIO_REFILL] appended='+added.length+' remaining='+state.getQueue().length);return added;
 })().finally(()=>{refillPromise=null});return refillPromise;
}
async function fastNextInQueue(){
 const next=state.getQueue()[0];
 if(!next)return state.getNowPlaying();
 state.setQueue(state.getQueue().slice(1));await activateTrack(next);broadcast('queue_updated',state.getQueueSnapshot());
 return next;
}
export async function prepareNextTrack() {
  pruneRadioQueue(state,(...args)=>streamHub.broadcast(...args));
  const existing=state.getQueue()[0];
  if(existing?.url){
    if(state.getPrefs().quietRadio||hasPreparedRadioIntro(existing))return existing;
  }
  if(prefetchPromise)return prefetchPromise;
  prefetchPromise=(async()=>{
    const revision=state.getPlaybackRevision(),intent=intentRevision,interaction=playbackInteractionRevision,current=state.getNowPlaying();
    const valid=()=>revision===state.getPlaybackRevision()&&intent===intentRevision&&interaction===playbackInteractionRevision;
    try{
      if(!state.getQueue().length)await refillRadioQueue();
      if(!valid())return null;
      const head=state.getQueue()[0];if(!head)return null;
      const headValid=()=>valid()&&state.getQueue()[0]?.id===head.id;
      if(!state.getPrefs().quietRadio){
        const intro=await createRadioIntro({track:head,previous:current,valid:headValid});
        if(!headValid())return null;
        if(intro){
          const audio=await synthesizeSpeech(intro.say);
          if(!headValid())return null;
          state.setQueue([{...head,introSay:intro.say,introAudioUrl:audio,introReason:'new_radio_batch',introAnnounced:false,introVersion:intro.version,introKey:intro.key,introSource:intro.source},...state.getQueue().slice(1)]);
          streamHub.broadcast('queue_updated',{...state.getQueueSnapshot()});
        }
      }
      return state.getQueue()[0]||null;
    }catch(error){console.warn('[prefetch]',error.message);return valid()?state.getQueue()[0]||null:null;}
    finally{prefetchPromise=null}
  })();return prefetchPromise;
}

function publishTrackIntro(track, segue){
  let message=null;
  const audioUrl=track.introAudioUrl||createSpeechStream(track.introSay,{
    valid:()=>!state.getPrefs().quietRadio,
    onCached:url=>{track.introAudioUrl=url;if(message){const updated=state.attachMessageAudio(message.id,url);if(updated)streamHub.broadcast('chat_message',updated)}},
    onError:error=>streamHub.broadcast('service_error',{message:error}),
    onWarning:warning=>streamHub.broadcast('service_warning',{message:warning}),
  });
  message=state.addMessage({role:'dj',text:track.introSay,audioUrl,reason:track.introReason||segue});
  streamHub.broadcast('chat_message',message);
  if(audioUrl)streamHub.broadcast('dj_speech',{id:message.id,messageId:message.id,audioUrl,text:track.introSay,segue,queued:true});
  return message;
}

export function announceUpcomingTrackIntro() {
  if (state.getPrefs().quietRadio) return null;
  const queue = state.getQueue();
  const next = queue[0];
  if (!next || !next.introSay || next.introAnnounced) {
    return null;
  }
  next.introAnnounced = true;
  state.setQueue(queue);

  const djMsg = publishTrackIntro(next, 'outro_talkover');
  return djMsg;
}

export async function resolveTrackList(playItems = [], availableTracks = [], {excludeTracks=[],artist='',limit=3,...constraints} = {}) {
  const results = [];
  let failure=null;
  for (const item of playItems) {
    if (results.length>=limit) break;
    if (!item || typeof item !== 'object') continue;
    if(artist && item.artist && !matchesArtist({artist:item.artist},artist))continue;
    if(item.id && excludeTracks.some(track=>(track.trackId||track.id)===item.id))continue;
    if(item.title && !excludePlayed([{...item,id:item.id||"requested"}],excludeTracks).length)continue;
    const selected = excludePlayed(availableTracks,excludeTracks).filter(track=>track.source==='ncm'&&matchesArtist(track,artist)&&matchesMusicConstraints(track,constraints)).find(track => (track.id === item.id || (artist && !item.id && item.title && matchesRequestedTrack(track,{title:item.title}))) && (!item.title || matchesRequestedTrack(track,{title:item.title,artist:artist?undefined:item.artist})));
    const query = artist ? (item.title ? `${item.title} ${artist}` : '') : item.query || `${item.title || ''} ${item.artist || ''}`.trim();
    if (!selected && !query) continue;
    let found;
    try { found = selected ? [selected] : await searchTracks(query, 1, {query, title:item.title, artist:artist?undefined:item.artist},{excludeTracks:[...excludeTracks,...results],artist,...constraints}); }
    catch(error) { failure=error; continue; }
    if (!found.length) continue;
    const track = found[0];
    const url = track.url || (await getSongUrl(track));
    if (url && matchesMusicConstraints(track,constraints) && excludePlayed([track],[...excludeTracks,...results]).length) results.push({ ...track, url });
  }
  if(!results.length && failure)throw failure;
  return results;
}

export async function activateTrack(track){
 if(track?.source!=='ncm'||!/^ncm:\d{1,20}$/.test(track.id)||track.url!=='/api/music/stream/ncm/'+track.id.slice(4))throw new Error('仅支持网易云已验证曲目');
 const nowPlaying=state.setNowPlaying(track);publishPrefs({playbackPaused:false});
 broadcast('now_playing',{nowPlaying,...state.getQueueSnapshot(),playbackRevision:state.getPlaybackRevision()});
 void Promise.resolve(pushToSpeaker(nowPlaying)).catch(()=>broadcast('service_error',{message:'外部音箱连接失败；本机播放不受影响。'}));return nowPlaying;
}
async function advanceQueue() {
  const expectedRevision = state.getPlaybackRevision();
  const expectedIntent = intentRevision,expectedInteraction=playbackInteractionRevision;
  pruneRadioQueue(state,(...args)=>streamHub.broadcast(...args));
  if (!state.getQueue().length || (!state.getPrefs().quietRadio && !hasPreparedRadioIntro(state.getQueue()[0]))) {
    await prepareNextTrack();
  }
  if (state.getPlaybackRevision() !== expectedRevision || intentRevision !== expectedIntent || playbackInteractionRevision !== expectedInteraction) return state.getNowPlaying();
  const next = state.shiftNextTrack();
  if (!next) { state.setNowPlaying(null); streamHub.broadcast('now_playing', {nowPlaying:null,...state.getQueueSnapshot(),playbackRevision:state.getPlaybackRevision()}); return null; }

  publishPrefs({playbackPaused: false});
  streamHub.broadcast('now_playing', { nowPlaying: next, ...state.getQueueSnapshot(), playbackRevision: state.getPlaybackRevision() });
  await pushToSpeaker(next);

  // 如果之前尾奏阶段没来得及提前播报（例如用户手动点了下一首），此时再补播串场
  if (!state.getPrefs().quietRadio && next.introSay && !next.introAnnounced) {
    next.introAnnounced = true;
    publishTrackIntro(next, 'talkover');
  }

  return next;
}

// Coalesce competing manual/end-of-track requests instead of skipping two songs.
export function playNextInQueue({expectedTrackId,expectedPlaybackRevision}={}) {
  if((expectedTrackId&&expectedTrackId!==state.getNowPlaying()?.id)||(Number.isFinite(expectedPlaybackRevision)&&expectedPlaybackRevision!==state.getPlaybackRevision()))return Promise.resolve(state.getNowPlaying());
  state.clearPendingSuggestion();
  if(nextPromise)return nextPromise;
  playbackInteractionRevision++;
  nextPromise=advanceQueue().finally(()=>{nextPromise=null});
  return nextPromise;
}

export function capturePlaybackIntent() {
  const identity=state.data,intent=intentRevision, playback=state.getPlaybackRevision(), interaction=playbackInteractionRevision, paused=state.getPrefs().playbackPaused;
  const queueKey=()=>state.getQueue().map(track=>track.id).join('\0');
  const queue=queueKey(),queueRevision=state.getQueueRevision();
  return ()=>identity===state.data && intent===intentRevision && playback===state.getPlaybackRevision() && interaction===playbackInteractionRevision && paused===state.getPrefs().playbackPaused && queue===queueKey() && queueRevision===state.getQueueRevision();
}
export function installInitialPlaylist(tracks,valid=()=>true) {
  if(!tracks.length || !valid())return null;
  intentRevision++;
  state.clearPendingSuggestion();
  tracks=filterAndDiversifyTracks(tracks,state,{limit:6}).map(t=>({...t,radioAuto:true}));
  if(!tracks.length)return null;
  state.setQueue(tracks.slice(1),{refillBlocked:false});
  // activateTrack publishes now_playing synchronously before awaiting the speaker.
  const activation=activateTrack(tracks[0]);
  activation.catch(()=>{});
  streamHub.broadcast('queue_updated',{...state.getQueueSnapshot()});
  return {nowPlaying:state.getNowPlaying(),playbackRevision:state.getPlaybackRevision(),valid:capturePlaybackIntent()};
}
