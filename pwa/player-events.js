export const PLAYER_EVENTS=Object.freeze({replace:'queue_replace',play:'play_now',current:'now_playing',queue:'queue_updated'});
export function receivePlayerEvent(type,payload,{renderNowPlaying,renderQueue,logger=console.info}){
 if(!Object.values(PLAYER_EVENTS).includes(type))return false;
 if(!payload||!Array.isArray(payload.queue))throw new Error('Invalid player event payload');
 logger('[WS] received '+type+' tracks='+(payload.queue.length+(payload.nowPlaying?1:0)));
 if(type===PLAYER_EVENTS.queue)renderQueue(payload.queue,payload);
 else{if(!Object.hasOwn(payload,'nowPlaying')||!Number.isFinite(payload.playbackRevision))throw new Error('Invalid current track event');renderNowPlaying(payload.nowPlaying,payload.queue,payload.playbackRevision,payload);}
 return true;
}
