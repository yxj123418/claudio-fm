// Legacy internal signatures delegate to the unified tools engine. No scanner or fallback provider.
import {tools,unwrapTool} from '../tools/index.js';
import {discoveryQueries,excludePlayed} from '../music-discovery.js';
import {matchesRequestedTrack} from '../track-match.js';
export async function searchTracks(query,limit=5,match=null,options={}){
  const args={query,limit:Math.max(1,Math.min(10,limit))};if(match?.title)args.title=match.title;if(match?.artist||options.artist)args.artist=match?.artist||options.artist;
  return unwrapTool(await tools.run('search_music',args,{musicOptions:options,constraints:options}));
}
export async function getSongUrl(trackOrId){const id=typeof trackOrId==='object'?trackOrId.id:trackOrId;return /^ncm:\d{1,20}$/.test(String(id))?'/api/music/stream/ncm/'+id.slice(4):null;}
export async function getRecommendTracks({excludeTracks=[],queries=[],limit=5,rotation=0,artist='',...constraints}={}){
  const opts={musicOptions:{excludeTracks},constraints};

  let failure,results=[];
  for(const query of (artist?[...new Set([...queries.filter(q=>q.includes(artist)),artist])]:queries.length?queries:discoveryQueries(rotation)).slice(0,3)){
    try{results.push(...excludePlayed(unwrapTool(await tools.run('search_music',{query,limit:Math.min(10,limit-results.length),...(artist?{artist}:{})},opts)),[...excludeTracks,...results]));if(results.length>=limit)break;}catch(error){failure=error;}
  }
  if(!results.length&&failure)throw failure;return results.slice(0,limit);
}
export async function resolveInitialTrack(item,{onlineSearch=searchTracks}={}){
  try{const found=await onlineSearch(item.artist+' '+item.title,1,{artist:item.artist,title:item.title});return {track:found.find(t=>t.source==='ncm'&&matchesRequestedTrack(t,item))||null};}catch{return {track:null};}
}
