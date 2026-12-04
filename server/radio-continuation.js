import {filterAndDiversifyTracks,recordingKeys,diversityState} from './music-diversity.js';
import {fallbackMusicSearch} from './music-fallback.js';
/** Legacy queues are automatic unless explicitly marked by a user search. */
export function pruneRadioQueue(store,broadcast=()=>{}){
 const queue=store.getQueue(),chosen=[],keys=new Set(),diversity=diversityState(store);
 for(const track of queue){
  if(recordingKeys(track).some(k=>keys.has(k)))continue;
  const allowed=track.radioAuto===false||filterAndDiversifyTracks([track],store,{excludeTracks:chosen,priorTracks:chosen,diversity,allowCooldownFallback:Boolean(track.cooldownRelaxation),ensurePlayable:Boolean(track.cooldownRelaxation),log:false}).length;
  if(!allowed)continue;
  if(track.radioAuto!==false&&chosen.some(t=>t.artist===track.artist))continue;
  chosen.push(track);recordingKeys(track).forEach(k=>keys.add(k));
 }
 if(chosen.length!==queue.length){store.setQueue(chosen);broadcast('queue_updated',store.getQueueSnapshot());}
 return chosen;
}
export function createRadioContinuation({store,run,broadcast=()=>{},capture=()=>()=>true,playlists=()=>null}){
 let pending=null,pendingRevision=null;
 return async function nextBatch(){
  if(store.isQueueRefillBlocked())return [];
  if(pending){const owner=pendingRevision,result=await pending;if(owner!==store.getPlaybackRevision()&&store.getQueue().length<=1)return nextBatch();return result;}
  const queue=pruneRadioQueue(store,broadcast);
  if(queue.length>1)return [];
  const valid=capture(),revision=store.getPlaybackRevision(),queueRevision=store.getQueueRevision();
  pendingRevision=revision;
  pending=(async()=>{
   try{
    const tracks=await fallbackMusicSearch({text:'自动续播',store,run,playlists:playlists(),valid,excludeTracks:[...queue,store.getNowPlaying()].filter(Boolean),limit:6});
    if(!valid()||store.isQueueRefillBlocked()||store.getQueueRevision()!==queueRevision||store.getPlaybackRevision()!==revision)return [];
    const fresh=filterAndDiversifyTracks(tracks,store,{excludeTracks:store.getQueue(),limit:6}).map(t=>({...t,radioAuto:true}));
    if(fresh.length){store.enqueue(fresh);broadcast('queue_updated',{...store.getQueueSnapshot()});console.info('[RADIO_REFILL] appended='+fresh.length+' remaining='+store.getQueue().length);}
    else broadcast('service_error',{message:'暂时没有找到满足冷却规则的新曲目，未循环旧歌单。可以稍后重试或明确点歌。'});
    return fresh;
   }catch(error){console.warn('[RADIO_REFILL] failed='+error.message);broadcast('service_error',{message:'新曲目暂时未就绪，未重播旧歌单。请稍后重试。'});return []}
   finally{pending=null}
  })();return pending;
 };
}
