import {resolveVerifiedTracks} from './session.js';
import {filterAndDiversifyTracks} from '../music-diversity.js';
import {PLAYER_EVENTS} from '../../pwa/player-events.js';
import crypto from 'node:crypto';
import {pruneRadioQueue} from '../radio-continuation.js';
const trackSchema={type:'object',required:['id','title','artist','url'],properties:{id:{type:'string',pattern:'^ncm:[0-9]{1,20}$'},title:{type:'string',minLength:1,maxLength:500},artist:{type:'string',minLength:1,maxLength:500},url:{type:'string',pattern:'^/api/music/stream/ncm/[0-9]{1,20}$'}},additionalProperties:true};
export const playerTool={name:'control_player',effect:'playback',description:'控制当前播放器或安排已验证的网易云曲目；纯查询不得调用。',timeoutMs:1000,
  parameters:{type:'object',required:['action'],additionalProperties:false,properties:{action:{type:'string',enum:['next','pause','resume','volume','volume_up','volume_down','like','dislike','play_tracks','replace_queue','queue_next','enqueue','quiet']},value:{type:'number',minimum:0,maximum:1},enabled:{type:'boolean'},tracks:{type:'array',maxItems:20,items:trackSchema},target:{type:'string',enum:['current','previous']}}},
  async execute({action,value,enabled,tracks=[],target='current',selection='automatic'},ctx){
    const store=ctx.store,broadcast=ctx.broadcast,controls=[];let reply='';
    if(ctx.signal.aborted||ctx.valid?.()===false||ctx.playbackValid?.()===false)return {ok:false,error:{code:'cancelled',message:'操作已取消'}};
    if(['play_tracks','replace_queue','queue_next','enqueue'].includes(action)&&!tracks.length)return {ok:false,error:{code:'invalid_arguments',message:'没有可播放曲目'}};
    if(tracks.length&&ctx.requireProvenance){
      const canonical=resolveVerifiedTracks(tracks,ctx);if(!canonical)return {ok:false,error:{code:'unverified_track',message:'播放曲目必须来自真实检索结果，不能猜测ID或音频地址。'}};
      tracks=selection==='explicit'?canonical:filterAndDiversifyTracks(canonical,store,{limit:20,ensurePlayable:true,constraints:ctx.constraints,priorTracks:action==='queue_next'?store.getQueue().slice(-1):[],excludeTracks:action==='queue_next'?store.getQueue():[]});
      tracks=tracks.map(t=>({...t,radioAuto:selection!=='explicit'}));
      if(!tracks.length)return {ok:false,error:{code:'no_eligible_tracks',message:'没有符合当前约束的可播曲目，请继续检索。'}};
    }
    const emit=(type,payload={})=>{const event={id:crypto.randomUUID(),type,payload:{...payload,serverHandled:true}};broadcast('player_control',event);controls.push(event);};
    const prefs=patch=>broadcast('prefs_updated',{prefs:store.updatePrefs(patch)});
    const activate=async track=>{const run=ctx.activate||((item)=>{const nowPlaying=store.setNowPlaying(item);prefs({playbackPaused:false});broadcast(PLAYER_EVENTS.current,{nowPlaying,...store.getQueueSnapshot(),playbackRevision:store.getPlaybackRevision()});return nowPlaying;});await run(track);};
    const queueChanged=()=>broadcast(PLAYER_EVENTS.queue,{...store.getQueueSnapshot()});
    ctx.onInteraction?.();
    if(['next','dislike','play_tracks','replace_queue'].includes(action))store.clearPendingSuggestion();
    if(action==='next'&&ctx.nextTrack){
      const previous=store.getNowPlaying()?.id;await ctx.nextTrack();queueChanged();ctx.onCommitted?.();return {ok:true,data:{controls,reply:previous!==store.getNowPlaying()?.id?'已切到下一首。':'待播队列暂无下一首，当前歌曲保持不变。',nowPlaying:store.getNowPlaying(),...store.getQueueSnapshot(),prefs:store.getPrefs()}};
    }
    if(action==='next'||action==='dislike'){
      pruneRadioQueue(store,broadcast);
      const next=store.getQueue()[0];if(next){store.setQueue(store.getQueue().slice(1));await activate(next);}else if(action==='dislike'){store.setNowPlaying(null);broadcast('now_playing',{nowPlaying:null,...store.getQueueSnapshot(),playbackRevision:store.getPlaybackRevision()});}
      emit(action);queueChanged();reply=next?'已切到：'+next.title+' — '+next.artist+'。':action==='dislike'?'记下这个雷区了，这首先停下。':'待播队列为空，告诉我想听什么吧。';
    }else if(action==='pause'||action==='resume'){
      prefs({playbackPaused:action==='pause'});emit(action);reply=action==='pause'?'音乐已暂停。':store.getNowPlaying()?'继续听这首。':'还没有正在播放的歌曲，告诉我想听什么吧。';
    }else if(action==='quiet'){prefs({quietRadio:enabled===true});emit('quiet',{enabled:enabled===true});reply=enabled?'已开启安静模式，只放音乐。':'已恢复播报。';
    }else if(action.startsWith('volume')){
      const level=Math.max(0,Math.min(1,value??(store.getPrefs().volume+(action==='volume_down'?-.05:.05))));prefs({volume:level});emit(action,{level});reply='音量已调到百分之'+Math.round(level*100)+'。';
    }else if(action==='like'){
      const track=target==='previous'?store.getRecentPlays(2).at(-2):store.getNowPlaying();if(track)store.likeTrack({...track,id:track.trackId||track.id});emit(action,{target});reply=track?'记下这首了，以后选歌会参考。只保存在本机，不会改动网易云收藏。':'现在没有可以记下的歌曲。';
    }else{
      const ids=new Set(tracks.map(t=>t.id)),tail=store.getQueue().filter(t=>!ids.has(t.id));
      const playing=Boolean(store.getNowPlaying());
      if(action==='enqueue')store.setQueue([...tail,...tracks],{refillBlocked:false});
      else if(action==='queue_next'&&playing)store.setQueue([...tracks,...tail],{refillBlocked:false});
      else{store.setQueue([...tracks.slice(1),...(['play_tracks','replace_queue'].includes(action)?[]:tail)],{refillBlocked:false});await activate(tracks[0]);}
      if(action==='replace_queue'){broadcast(PLAYER_EVENTS.replace,{...store.getQueueSnapshot(),nowPlaying:store.getNowPlaying(),playbackRevision:store.getPlaybackRevision()});broadcast(PLAYER_EVENTS.play,{nowPlaying:store.getNowPlaying(),...store.getQueueSnapshot(),playbackRevision:store.getPlaybackRevision()});}
      queueChanged();reply=action==='queue_next'&&playing?'好，就接这首。':'已安排播放。';
    }
    ctx.onCommitted?.();
    return {ok:true,data:{controls,reply,nowPlaying:store.getNowPlaying(),...store.getQueueSnapshot(),prefs:store.getPrefs()}};
  }
};
