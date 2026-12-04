import fs from 'node:fs';
import path from 'node:path';
import {config} from './config.js';
import {getNeteaseLyricResult,findNeteaseRecording} from './adapters/netease.js';
import {matchesRecording,normalizeLyricPayload} from '../pwa/lyrics-core.js';
const cache=new Map(),inflight=new Map();
const empty=(status='not_found',checkedSources=[])=>({status,syncedLyrics:null,plainLyrics:null,instrumental:false,checkedSources});
function localLyrics(track){
  if(track.source!=='local'||!String(track.id).startsWith('local:'))return null;
  const root=fs.realpathSync(config.paths.musicDir),audio=path.resolve(root,track.id.slice(6)),rel=path.relative(root,audio);
  if(rel.startsWith('..')||path.isAbsolute(rel))return null;
  const candidate=audio.slice(0,-path.extname(audio).length)+'.lrc';
  if(!fs.existsSync(candidate))return null;
  const real=fs.realpathSync(candidate),relative=path.relative(root,real);
  if(relative.startsWith('..')||path.isAbsolute(relative)||fs.statSync(real).size>1024*1024)return null;
  const text=fs.readFileSync(real,'utf8').replace(/^\uFEFF/,'');
  return {status:'found',source:'local',sourceLabel:'本地歌词',...normalizeLyricPayload({syncedLyrics:text})};
}
async function lrclibLyrics(track,{deadline=Infinity}={}){
  const query=new URLSearchParams({track_name:track.title,artist_name:track.artist,duration:String(track.durationSec)});
  if(track.album&&!['Audius','本地音乐库'].includes(track.album))query.set('album_name',track.album);
  const options={headers:{'User-Agent':'Claudio/0.2.8 (desktop radio)'},signal:AbortSignal.timeout(6000)};
  let failed=false;
  // Some recordings exist in search but not under the provider's exact album key.
  for(const [route,params] of [['get',query],['search',new URLSearchParams({track_name:track.title,artist_name:track.artist})]]){
    if(Date.now()>=deadline)return empty('unavailable');
    try{
      const response=await fetch('https://lrclib.net/api/'+route+'?'+params,{...options,signal:AbortSignal.timeout(Math.max(1,Math.min(6000,deadline-Date.now())))});
      if(response.status===404)continue;
      if(!response.ok){failed=true;continue}
      const payload=await response.json();const rows=Array.isArray(payload)?payload:[payload];
      for(const row of rows.filter(row=>matchesRecording(row,track))){
        const lyrics=normalizeLyricPayload(row);
        if(lyrics.syncedLyrics||lyrics.plainLyrics||lyrics.instrumental)return {status:'found',source:'lrclib',sourceLabel:'LRCLIB',...lyrics};
      }
    }catch{failed=true}
  }
  return empty(failed?'unavailable':'not_found');
}
export async function getTrackLyrics(track,{durationSec,refresh=false,budgetMs=Infinity}={}){
  const deadline=Date.now()+budgetMs,remaining=()=>Math.max(1,deadline-Date.now());
  if(!track)return empty();
  const actual={...track,durationSec:Number(durationSec)>0?Number(durationSec):track.durationSec};
  try{const local=localLyrics(actual);if(local)return local}catch{}
  const key=[actual.id,actual.title,actual.artist,Math.round(actual.durationSec||0)].join('|');
  const entry=cache.get(key);if(!refresh&&entry&&Date.now()<entry.until)return entry.data;
  // A short radio lookup must not shorten the normal UI lyric request.
  const inflightKey=Number.isFinite(budgetMs) ? key+'|bounded' : key;
  const pending=inflight.get(key) || inflight.get(inflightKey);
  if(pending){
    if(!Number.isFinite(budgetMs))return pending;
    let timer;try{return await Promise.race([pending,new Promise(resolve=>{timer=setTimeout(()=>resolve(empty('unavailable')),remaining())})])}finally{clearTimeout(timer)}
  }
  const task=(async()=>{
    const checked=[],statuses=[];
    if(actual.source==='ncm'){
      checked.push('网易云');const native=await getNeteaseLyricResult(actual.id,{timeoutMs:Math.min(17000,remaining())});
      if(native.status==='found')return {...native,checkedSources:checked};statuses.push(native.status);
    }
    if(Date.now()>=deadline)return empty('unavailable',checked);
    if(!actual.title||!actual.artist||!(actual.durationSec>0))return empty(statuses.includes('unavailable')?'unavailable':'not_found',checked);
    checked.push('LRCLIB');const library=await lrclibLyrics(actual,{deadline});
    if(library.status==='found')return {...library,checkedSources:checked};statuses.push(library.status);
    if(actual.source!=='ncm'&&Date.now()<deadline){
      checked.push('网易云');
      try{
        const recording=await findNeteaseRecording(actual,{timeoutMs:remaining()});
        if(recording&&Date.now()<deadline){const cross=await getNeteaseLyricResult(recording.id,{timeoutMs:Math.min(17000,remaining())});if(cross.status==='found')return {...cross,checkedSources:checked};statuses.push(cross.status)}
      }catch{statuses.push('unavailable')}
    }
    return empty(statuses.includes('unavailable')?'unavailable':'not_found',checked);
  })();
  inflight.set(inflightKey,task);
  try{const data=await task;if(cache.size>=200)cache.delete(cache.keys().next().value);if(data.status==='found'||!Number.isFinite(budgetMs))cache.set(key,{data,until:Date.now()+(data.status==='found'?3600000:30000)});return data}finally{inflight.delete(inflightKey)}
}
