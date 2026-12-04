import {recordNeteaseStage} from '../music-flow.js';
import {musicTimeout} from '../music-budget.js';
import {Readable} from 'node:stream';
import {config} from '../config.js';
import {ncmClient,NcmError} from '../ncm-service.js';
import {excludePlayed,uniqueTracks} from '../music-discovery.js';
import {audioExtension} from '../audio-utils.js';
import {matchesRecording,normalizeLyricPayload} from '../../pwa/lyrics-core.js';
import {matchesRequestedTrack,matchesArtist,matchesMusicConstraints} from '../track-match.js';
const ID=/^\d{1,20}$/;
const call=(name,params={},options={})=>ncmClient.request(name,{...params,cookie:config.ncm.cookie||{}},{...options,timeoutMs:musicTimeout(options.timeoutMs||8500)});
function remoteUrl(raw){
  const url=new URL(raw);
  if(!['http:','https:'].includes(url.protocol)||url.username||url.password||!/(^|\.)music\.(126\.net|163\.com)$/.test(url.hostname))throw new Error('网易云返回了不支持的音频地址');
  url.protocol='https:';return url.href;
}
export async function getNeteaseUrl(id){
  const raw=String(id).replace(/^ncm:/,'');if(!ID.test(raw))return null;
  const data=await call('song_url_v1',{id:raw,level:'standard',unblock:'false'});const row=data?.data?.[0];
  if(!row?.url||row.code<0||(row.freeTrialInfo&&row.freeTrialInfo!=='null'))return null;
  return remoteUrl(row.url);
}
export async function getNeteaseLyricResult(id,{timeoutMs=17000}={}){
  const deadline=Date.now()+timeoutMs;
  const raw=String(id).replace(/^ncm:/,'');
  if(!ID.test(raw))return {status:'not_found'};
  let failures=0;
  for(const endpoint of ['lyric_new','lyric']){
    try{
      if(Date.now()>=deadline)break;
      const data=await call(endpoint,{id:raw},{timeoutMs:deadline-Date.now()});
      const lyrics=normalizeLyricPayload(data);
      if(lyrics.syncedLyrics||lyrics.plainLyrics||lyrics.instrumental)return {status:'found',source:'ncm',sourceLabel:'网易云',...lyrics};
    }catch{failures++}
  }
  return {status:failures===2||Date.now()>=deadline?'unavailable':'not_found'};
}
// Compatibility for existing string-only callers.
export async function getNeteaseLyrics(id){const result=await getNeteaseLyricResult(id);return result.syncedLyrics||result.plainLyrics||''}
export async function findNeteaseRecording(track,options={}){
  const data=await call('cloudsearch',{keywords:track.title+' '+track.artist,limit:12},options);
  return (data?.result?.songs||[]).map(s=>({id:'ncm:'+s.id,trackName:s.name,artistName:(s.ar||s.artists||[]).map(a=>a.name).join(' / '),duration:(s.dt||s.duration||0)/1000}))
    .filter(row=>matchesRecording(row,track)).sort((a,b)=>Math.abs(a.duration-track.durationSec)-Math.abs(b.duration-track.durationSec))[0]||null;
}
async function hasAudio(url){
  let response,reader;
  try{
    response=await fetch(url,{headers:{Range:'bytes=0-4095'},signal:AbortSignal.timeout(musicTimeout(7000))});
    if(!response.ok||!/^audio\//i.test(response.headers.get('content-type')||''))return false;
    reader=response.body?.getReader();if(!reader)return false;
    let prefix=Buffer.alloc(0);while(prefix.length<16){const row=await reader.read();if(row.done)break;prefix=Buffer.concat([prefix,Buffer.from(row.value)]);}
    return Boolean(audioExtension(prefix));
  }catch{return false}finally{if(reader)await reader.cancel().catch(()=>{});else await response?.body?.cancel().catch(()=>{})}
}
function mapSong(s){return {id:`ncm:${s.id}`,title:s.name,artist:(s.ar||s.artists||[]).map(a=>a.name).join(' / '),artistNames:(s.ar||s.artists||[]).map(a=>a.name),album:s.al?.name||s.album?.name||'',durationSec:Math.round((s.dt||s.duration||0)/1000),coverUrl:s.al?.picUrl||s.album?.picUrl||null,source:'ncm'}}
async function playableTracks(candidates,count){
  const results=[];let failure=null,denied=0,checked=0;
  const deadline=Date.now()+18000;
  for(let i=0;i<candidates.length && results.length<count && Date.now()<deadline;i+=3){
    const batch=await Promise.all(candidates.slice(i,i+3).map(async track=>{
      checked++;
      try{const url=await getNeteaseUrl(track.id);if(!url){denied++;return null}if(await hasAudio(url))return {...track,url:'/api/music/stream/ncm/'+track.id.slice(4)};failure ||= new NcmError('搜索已找到歌曲，但音频连接失败，请检查网络后重试','audio_unavailable');}
      catch(error){failure=error}
      return null;
    }));results.push(...batch.filter(Boolean));
  }
  if(!results.length && failure)throw failure;
  if(!results.length && checked && denied===checked)throw new NcmError('搜索已找到歌曲，但账号没有这些版本的完整播放权限；未使用试听或其他歌曲替代','permission_denied');
  return results.slice(0,count);
}
export async function searchNeteaseTracks(keywords,limit=5,match=null,{excludeTracks=[],offset=0,artist='',exclude_artists=[],exclude_titles=[],exclude_genres=[]}={}){
  const count=Math.max(1,Math.min(10,Number(limit)||5));let failure=null;
  const seen=new Set();
  // The two official search endpoints do not always return the same catalogue.
  for(const endpoint of ['cloudsearch','search']){
    try{
      // Once the first page contains only recent plays, discover the next page
      // rather than silently reusing its first few songs. No unbounded crawling.
      for(let page=0;page<(excludeTracks.length?3:1);page++){
        const data=await call(endpoint,{keywords,limit:40,offset:offset+page*40});
        const rows=data?.result?.songs||[];
        const candidates=excludePlayed(uniqueTracks(rows.filter(s=>s.id&&s.name).map(mapSong)),excludeTracks)
          .filter(t=>matchesArtist(t,artist)&&matchesMusicConstraints(t,{exclude_artists,exclude_titles,exclude_genres})&&(!match||matchesRequestedTrack(t,match))&&!seen.has(t.id)).slice(0,24);
        candidates.forEach(t=>seen.add(t.id));
        const results=await playableTracks(candidates,count);recordNeteaseStage(endpoint,rows.length,candidates.length,results.length);if(results.length)return results;
        if(rows.length<40)break;
      }
    }catch(error){failure=error}
  }
  if(failure)throw failure;
  return [];
}
export async function recommendNeteaseTracks(limit=5,{excludeTracks=[],exclude_artists=[],exclude_titles=[],exclude_genres=[]}={}){
  if(!config.ncm.cookie)return [];
  const data=await call('recommend_songs');
  const songs=data?.data?.dailySongs||data?.recommend||[];
  return playableTracks(excludePlayed(uniqueTracks(songs.filter(s=>s.id&&s.name).map(mapSong)),excludeTracks).filter(t=>matchesMusicConstraints(t,{exclude_artists,exclude_titles,exclude_genres})).slice(0,24),limit);
}
let loginCache=null,loginPending=null;
export async function getNeteaseLoginStatus({refresh=false}={}){
  const cookie=config.ncm.cookie;
  if(!cookie)return {status:'guest',loggedIn:false,message:'未登录；可搜索公开曲目，账号歌曲可扫码登录'};
  if(!refresh && loginCache?.cookie===cookie && Date.now()-loginCache.time<60000)return loginCache.value;
  if(loginPending?.cookie===cookie)return loginPending.promise;
  const promise=(async()=>{
    let value;
    try{const result=await call('login_status');const data=result?.data||result;
      const valid=Boolean(data?.account?.id && data?.profile?.userId);
      value={status:valid?'logged_in':'expired',loggedIn:valid,message:valid?'网易云账号已验证登录':'登录已失效，请重新扫码'};
    }catch(error){value={status:error.code==='login_expired'?'expired':'unavailable',loggedIn:false,message:error.message}}
    if(config.ncm.cookie===cookie)loginCache={cookie,time:Date.now(),value};
    return value;
  })();
  loginPending={cookie,promise};try{return await promise}finally{if(loginPending?.promise===promise)loginPending=null}
}
export async function streamNeteaseTrack(req,res,id){
  if(!ID.test(id)){res.writeHead(400);res.end('Invalid track ID');return}
  const range=req.headers.range;if(range&&!/^bytes=\d*-\d*$/.test(range)){res.writeHead(416);res.end();return}
  const controller=new AbortController();const cancel=()=>controller.abort();res.once('close',cancel);
  const timer=setTimeout(cancel,20000);
  try{
    const url=await getNeteaseUrl(id);if(!url)throw new Error('该歌曲当前无完整播放权限，请登录有权限的账号或换一首');
    const response=await fetch(url,{headers:range?{Range:range}:{},signal:controller.signal});
    if(!response.ok||!/^audio\//i.test(response.headers.get('content-type')||'')){await response.body?.cancel();throw new Error('网易云音频暂不可用，请换一首重试')}
    clearTimeout(timer);
    const headers={'Cache-Control':'no-store'};for(const name of ['content-type','content-length','content-range','accept-ranges']){const value=response.headers.get(name);if(value)headers[name]=value}
    res.writeHead(response.status,headers);const body=Readable.fromWeb(response.body);res.once('close',()=>body.destroy());body.on('error',()=>res.destroy());
    await new Promise(resolve=>{res.once('finish',resolve);res.once('close',resolve);body.pipe(res)});
  }catch(error){if(!res.headersSent&&!res.destroyed){res.writeHead(502,{'Content-Type':'application/json'});res.end(JSON.stringify({ok:false,error:error.message}))}else if(!res.destroyed)res.destroy()}
  finally{clearTimeout(timer);res.removeListener('close',cancel)}
}
export async function createLoginQr(){
  const result=await call('login_qr_key');const key=result?.data?.unikey||result?.unikey;if(!key)throw new Error('暂时无法生成登录二维码');
  const image=await call('login_qr_create',{key,qrimg:true});return {key,image:image.data?.qrimg||image.qrimg};
}
export async function checkLoginQr(key){if(!/^[\w-]{8,200}$/.test(String(key)))throw new Error('二维码已失效');return call('login_qr_check',{key})}

// Catalogue lookups are private implementation details of tools/music.js.
export async function searchNeteasePlaylist(keyword,limit=6,options={}){
  const data=await call('cloudsearch',{keywords:keyword,type:1000,limit:5});
  recordNeteaseStage('playlist_search',data?.result?.playlists?.length||0,0,0);
  for(const playlist of (data?.result?.playlists||[]).slice(0,3)){
    const detail=await call('playlist_detail',{id:playlist.id});
    let songs=detail?.playlist?.tracks||[];
    if(!songs.length&&detail?.playlist?.trackIds?.length){const ids=detail.playlist.trackIds.slice(0,24).map(t=>t.id).join(',');songs=(await call('song_detail',{ids})).songs||[];}
    const candidates=excludePlayed(songs.filter(s=>s.id&&s.name).map(mapSong),options.excludeTracks||[]).filter(t=>matchesMusicConstraints(t,options)).slice(0,24);
    const selected=options.distinctArtists?candidates.filter((track,index,list)=>!list.slice(0,index).some(previous=>previous.artist===track.artist)):candidates;
    const tracks=await playableTracks(selected,limit);recordNeteaseStage('playlist_detail',songs.length,selected.length,tracks.length);if(tracks.length)return {id:String(playlist.id),title:playlist.name,source:'ncm',tracks};
  }
  return {id:null,title:keyword,source:'ncm',tracks:[]};
}
export async function getNeteaseArtistTopSongs(artist,limit=2,options={}){
  const data=await call('cloudsearch',{keywords:artist,type:100,limit:8});
  const selected=(data?.result?.artists||[]).find(a=>matchesArtist({artist:a.name},artist));
  if(!selected)return [];
  const result=await call('artist_top_song',{id:selected.id});
  const candidates=excludePlayed((result?.songs||result?.hotSongs||[]).filter(s=>s.id&&s.name).map(mapSong),options.excludeTracks||[]).filter(t=>matchesArtist(t,artist)&&matchesMusicConstraints(t,options)).slice(0,24);
  return playableTracks(candidates,limit);
}

export async function searchNeteaseLyrics(lyricsQuery,limit=5,options={}){
 let failure;
 for(const endpoint of ['cloudsearch','search']){
  try{
   const data=await call(endpoint,{keywords:lyricsQuery,type:1006,limit:40},options);
   const songs=data?.result?.songs||[];
   const rows=songs.filter(s=>s.id&&s.name).map(s=>({...mapSong(s),lyricExcerpt:typeof s.lyrics==='string'?s.lyrics:Array.isArray(s.lyrics)?s.lyrics.join(' '):''})).filter(t=>matchesMusicConstraints(t,options));
   const playable=await playableTracks(rows.slice(0,24),limit);if(playable.length)return playable;
  }catch(error){failure=error;}
 }
 try{const rows=await searchNeteaseTracks(lyricsQuery,limit,null,options);if(rows.length)return rows;}catch(error){failure=error;}
 if(failure)throw failure;return [];
}
export async function getNeteaseCharts(){const result=await call('toplist');return {fetchedAt:new Date().toISOString(),charts:(result.list||[]).map(t=>({id:String(t.id),name:t.name,updateTime:t.updateTime,updateFrequency:t.updateFrequency}))};}
export async function getNeteaseChartTracks(id,limit=8,options={}){const result=await call('top_list',{id});return {id:String(id),name:result.playlist?.name,updateTime:result.playlist?.updateTime,fetchedAt:new Date().toISOString(),tracks:await playableTracks((result.playlist?.tracks||[]).filter(s=>s.id&&s.name).map(mapSong).filter(t=>matchesMusicConstraints(t,options)).slice(0,40),limit)};}
export async function getNeteaseNewTracks(type=0,limit=8,options={}){const result=await call('top_song',{type});return {fetchedAt:new Date().toISOString(),tracks:await playableTracks((result.data||[]).filter(s=>s.id&&s.name).map(mapSong).filter(t=>matchesMusicConstraints(t,options)).slice(0,40),limit)};}
