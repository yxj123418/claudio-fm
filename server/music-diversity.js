import {localTimeContext} from './time-context.js';
import {normalizeMetadata} from '../pwa/lyrics-core.js';
import {matchesMusicConstraints} from './track-match.js';
const DAY=86400000;
export const artistKey=value=>normalizeMetadata(String(value||'')).replace(/\s/g,'');
export function artistNames(track){return [...new Map((Array.isArray(track?.artistNames)?track.artistNames:String(track?.artist||'').split(/\s*(?:\/|&|、|；|;| feat\.? | ft\.? )\s*/i)).filter(Boolean).map(name=>[artistKey(name),name])).values()]}
export function recordingKeys(track){const id=String(track?.trackId||track?.id||'').replace(/^ncm:/,'');return [id?'id:'+id:'',track?.title?'name:'+artistKey(track.title)+'|'+artistNames(track).map(artistKey).sort().join('&'):''].filter(Boolean)}
export function trackStyle(track){return String(track?.style||track?.genre||track?.genres?.[0]||'')}
function snapshot(store){return store?.data||store||{}}
export function dayKey(date,timezone){return localTimeContext(timezone,date).localDate}
export function diversityState(store,{now=Date.now(),timezone}={}){
 const data=snapshot(store),history=(data.playHistory||data.plays||[]).slice(-50),zone=timezone||data.onboarding?.timezone;
 const recent=history.filter((t,i)=>i>=history.length-30||now-Date.parse(t.playedAt)<DAY),cooling=new Map(),counts=new Map();
 const add=name=>{if(artistKey(name))cooling.set(artistKey(name),name)};
 for(const t of history.slice(-6))artistNames(t).forEach(add);
 if(data.nowPlaying)artistNames(data.nowPlaying).forEach(add);
 for(const t of history){if(dayKey(Date.parse(t.playedAt)||0,zone)!==dayKey(now,zone))continue;for(const name of artistNames(t)){const key=artistKey(name),n=(counts.get(key)||0)+1;counts.set(key,n);if(n>=3)add(name)}}
 const today=data.artistDailyCounts;
 if(today?.date===dayKey(now,zone))for(const entry of Object.values(today.artists||{})){if(entry.count>=3)add(entry.name)}
 const temporary=(data.musicCooldowns||[]).filter(c=>c.expiresAt>now);
 temporary.flatMap(c=>c.artists||[]).forEach(add);
 return {recent,cooldownArtists:[...cooling.values()],cooldownStyles:[...new Set(temporary.flatMap(c=>c.styles||[]))]};
}
/** Deterministic. Only cooldowns may relax; dislikes, recent recordings and the
 * current artist remain hard boundaries. Never replay a rejected recording. */
export function filterAndDiversifyTracks(candidates,store,options={}){
 const data=snapshot(store),{recent,cooldownArtists,cooldownStyles}=options.diversity||diversityState(store,options);
 const excluded=[...(options.ensurePlayable?(data.playHistory||data.plays||[]).slice(-50):recent),...(options.excludeTracks||[])],seen=new Set(excluded.flatMap(recordingKeys));
 const prior=new Set((options.priorTracks||[]).flatMap(artistNames).map(artistKey)),current=new Set(artistNames(data.nowPlaying).map(artistKey));
 const recentArtists=new Set((data.playHistory||data.plays||[]).slice(-6).flatMap(artistNames).map(artistKey));
 const explicit=artistKey(options.explicitArtist),cool=new Set(cooldownArtists.map(artistKey));
 const eligible=(candidates||[]).filter(t=>t?.id&&t.title&&t.url&&!recordingKeys(t).some(k=>seen.has(k))&&matchesMusicConstraints(t,options.constraints||{}));
 const choose=tier=>{
  const output=[],keys=new Set(seen),artists=new Set(prior);
  for(const track of eligible){
   const names=artistNames(track).map(artistKey),requested=explicit&&names.includes(explicit);
   if(recordingKeys(track).some(k=>keys.has(k)))continue;
   if(!requested&&(names.some(n=>artists.has(n)||(tier===0?cool.has(n):tier===1?recentArtists.has(n)||current.has(n):current.has(n)))||(tier===0&&cooldownStyles.some(s=>artistKey(s)===artistKey(trackStyle(track))))))continue;
   output.push({...track,...tier?{cooldownRelaxation:tier}:{}});recordingKeys(track).forEach(k=>keys.add(k));names.forEach(n=>artists.add(n));
   if(output.length>=(tier?Math.min(3,options.limit||6):options.limit||6))break;
  }
  return output;
 };
 let tier=0,output=choose(0);
 if(!output.length&&eligible.length&&options.allowCooldownFallback!==false){for(tier=1;tier<=2;tier++){output=choose(tier);if(output.length)break;}}
 if(!output.length&&options.ensurePlayable){
  // Relax only recommendation cooldowns, never user exclusions or invalid sources.
  const hard=new Set((options.excludeTracks||[]).flatMap(recordingKeys));
  const pool=(candidates||[]).filter(t=>t?.id&&t.title&&t.url&&!recordingKeys(t).some(k=>hard.has(k))&&matchesMusicConstraints(t,options.constraints||{}));
  for(const candidates of [eligible,pool]){
   const keys=new Set(),artists=new Set();
   for(const t of candidates){if(recordingKeys(t).some(k=>keys.has(k))||artistNames(t).some(n=>artists.has(artistKey(n))))continue;output.push({...t,cooldownRelaxation:3});recordingKeys(t).forEach(k=>keys.add(k));artistNames(t).forEach(n=>artists.add(artistKey(n)));if(output.length>=(options.limit||6))break;}
   if(output.length){tier=3;break;}
  }
 }
 if(options.log!==false)console.info('[DIVERSITY] candidates='+(candidates||[]).length+' eligible='+eligible.length+' accepted='+output.length+' relaxation='+(output.length?tier:0)+' cooldownArtists='+JSON.stringify(cooldownArtists));
 return output;
}

export function diversityPrompt(store,options={}){const d=diversityState(store,options);return '选歌硬约束：cooldown_artists: '+JSON.stringify(d.cooldownArtists)+'；cooldown_styles: '+JSON.stringify(d.cooldownStyles)+'。绝对不要选择冷却歌手，跳出此前聊过的歌手，探索同氛围其他音乐人；每个歌手最多一首，近期曲目禁止重复。';}
