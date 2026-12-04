import {STYLE_LABELS,musicStyleRequest} from './music-style.js';
import {diversityState,filterAndDiversifyTracks,trackStyle,artistKey} from './music-diversity.js';
import {localTimeContext} from './time-context.js';
export function fallbackQueries(input,store,{switchStyle=false}={}){
 const current=store.getNowPlaying(),constraints=store.getMusicAvoidance(),d=diversityState(store),request=musicStyleRequest(input);
 const time=localTimeContext(store.getOnboarding().timezone),scene=request?.scene||(/深夜|雨夜|睡前|清晨|午后|工作|写代码/.exec(input)?.[0])||(time.hour>=21||time.hour<6?'深夜':time.hour<12?'清晨':'午后');
 const requested=request?.style||STYLE_LABELS.find(g=>input.includes(g));
 const hardBanned=constraints.exclude_genres.filter(Boolean).map(artistKey);
 const allowed=query=>!hardBanned.some(b=>artistKey(query).includes(b));
 // Emotion language has several high-hit searches, not one literal “激情一点的”.
 if(request?.queries.length)return [...new Set(request.queries.filter(allowed).map(q=>scene+' '+q))];
 const banned=[...hardBanned,...d.cooldownStyles.map(artistKey),...(switchStyle?[artistKey(trackStyle(current))]:[])].filter(Boolean);
 if(requested)return allowed(requested)?[scene+' '+requested,requested,requested+' 精选']:[];
 const genres=STYLE_LABELS.filter(g=>!banned.some(b=>artistKey(g).includes(b)||b.includes(artistKey(g))));
 const rotation=(store.getPlayHistory?.().length||0)%Math.max(1,genres.length);
 const ordered=[...genres.slice(rotation),...genres.slice(0,rotation)];
 return [...new Set(ordered.map(g=>scene+' '+g))].slice(0,3);
}
/** Empty or failed catalogue results always try the next mapped query. All
 * failures stay observable and are closed by the calling route's user message. */
export async function fallbackMusicSearch({text='',store,run,playlists,valid=()=>true,switchStyle=false,limit=6,excludeTracks=[]}){
 const d=diversityState(store),constraints=store.getMusicAvoidance();
 let tracks=[],failure=null;
 const invoke=async(name,args,ctx)=>{try{return await run(name,args,ctx)}catch(error){console.warn('[MUSIC_FALLBACK] '+name+' threw code='+(error.code||'tool_error'));return {ok:false,error:{code:error.code||'tool_error',message:'网易云检索失败'}}}};
 for(const keyword of fallbackQueries(text,store,{switchStyle})){
  if(!valid())return [];
  const ctx={constraints,playlists,musicOptions:{excludeTracks:[...d.recent,...excludeTracks]},diversity:{limit:10,excludeTracks:[...excludeTracks,...tracks],constraints}};
  const accept=result=>{
   const rows=Array.isArray(result?.data)?result.data:result?.data?.tracks||[];
   if(!result?.ok)failure=result?.error||{code:'tool_error'};
   console.info('[MUSIC_FALLBACK] result keyword='+JSON.stringify(keyword)+' ok='+Boolean(result?.ok)+' candidates='+rows.length+(result?.error?' code='+result.error.code:''));
   return filterAndDiversifyTracks([...tracks,...rows.map(t=>({...t,style:t.style||STYLE_LABELS.find(g=>keyword.includes(g))||keyword,styleSource:t.styleSource||'playlist_query'}))],store,{constraints,excludeTracks,limit});
  };
  console.info('[MUSIC_FALLBACK] search_playlist keyword='+JSON.stringify(keyword));
  const playlist=await invoke('search_playlist',{keyword,limit:10},ctx);
  if(!valid())return [];
  let selected=accept(playlist);
  if(!selected.length){
   console.info('[MUSIC_FALLBACK] retry search_music keyword='+JSON.stringify(keyword));
   const single=await invoke('search_music',{query:keyword,limit:10},ctx);
   if(!valid())return [];selected=accept(single);
  }
  tracks=selected;
  if(tracks.length>=Math.min(limit,2))break;
 }
 if(!tracks.length&&failure)throw Object.assign(new Error(failure.message||'未找到可播放曲目'),{code:failure.code});
 return tracks;
}
