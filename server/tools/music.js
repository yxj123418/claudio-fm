import {searchNeteaseTracks,searchNeteasePlaylist,getNeteaseArtistTopSongs} from '../adapters/netease.js';
import {textSchema,limitSchema} from './registry.js';
import {filterAndDiversifyTracks} from '../music-diversity.js';
import {matchesMusicConstraints} from '../track-match.js';

const unavailable=()=>({ok:false,error:{code:'not_found',message:'网易云没有找到符合要求的完整可播音源；可能暂无版权或账号无权限，当前播放保持不变。'}});
export const normalizeTrack=t=>({...t,cover:t.cover||t.coverUrl||null,duration:t.duration??t.durationSec??0});
export function createMusicTools({search=searchNeteaseTracks,playlist=searchNeteasePlaylist,topSongs=getNeteaseArtistTopSongs}={}){
  const options=ctx=>({...ctx.musicOptions,...ctx.constraints,...(ctx.diversity?{distinctArtists:true}:{})});
  const clean=(tracks,ctx)=>(tracks||[]).filter(t=>t?.source==='ncm'&&/^ncm:\d{1,20}$/.test(t.id)&&t.url&&!t.preview&&matchesMusicConstraints(t,ctx.constraints||{})).map(normalizeTrack);
  const schema=properties=>({type:'object',properties,additionalProperties:false});
  return [
    {name:'search_music',effect:'read',catalogue:true,description:'仅通过网易云按歌名、歌手或关键词检索完整可播单曲，返回已验证的同源音频地址；不会自动播放。',parameters:{...schema({query:textSchema,artist:textSchema,title:textSchema,limit:limitSchema}),anyOf:[{type:'object',required:['query']},{type:'object',required:['artist']},{type:'object',required:['title']}]},timeoutMs:5000,async execute(args,ctx){
      const query=args.query||[args.title,args.artist].filter(Boolean).join(' ');
      const match=args.title?{title:args.title,artist:args.artist}:null;
      const rows=await search(query,args.limit||5,match,{...options(ctx),artist:args.artist||ctx.musicOptions?.artist||''});
      const tracks=clean(rows,ctx),meta={catalogueHits:rows.length};
      return tracks.length?{ok:true,data:tracks,meta}:{...unavailable(),meta};
    }},
    {name:'search_playlist',effect:'read',catalogue:true,description:'优先匹配用户保存的歌单，再搜索网易云歌单；获取真实曲目并核实可播放链接，不自动播放。',parameters:{...schema({keyword:textSchema,limit:limitSchema}),required:['keyword']},timeoutMs:5000,async execute({keyword,limit=6},ctx){
      const collections=ctx.playlists?.collections||[];
      const saved=collections.find(p=>typeof p.name==='string'&&(p.name.includes(keyword)||keyword.includes(p.name)));
      let result;
      if(saved?.tracks?.length){
        const rows=saved.tracks.slice(0,limit),resolved=new Array(rows.length);let cursor=0;
        await Promise.all(Array.from({length:Math.min(3,rows.length)},async()=>{while(cursor<rows.length&&!ctx.signal.aborted){const i=cursor++,row=rows[i];try{resolved[i]=await search([row.title,row.artist].filter(Boolean).join(' '),1,{title:row.title,artist:row.artist},options(ctx));}catch{resolved[i]=[];}}}));
        result={id:saved.id||null,title:saved.name,source:'saved',tracks:resolved.flat().filter(Boolean)};
      }
      if(!result?.tracks.length)result=await playlist(keyword,limit,options(ctx));
      let tracks=clean(result?.tracks,ctx);
      if(ctx.diversity)tracks=filterAndDiversifyTracks(tracks,ctx.store,{...ctx.diversity,constraints:ctx.constraints,limit});
      const meta={catalogueHits:result?.tracks?.length||0};
      return tracks.length?{ok:true,data:{...result,tracks},meta}:{...unavailable(),meta};
    }},
    {name:'get_artist_top_songs',effect:'read',catalogue:true,description:'查询指定歌手/乐队在网易云的热门代表作品并核实播放权限；适合真实查询或静默预热，不自动播放。',parameters:{...schema({artist:textSchema,limit:limitSchema}),required:['artist']},timeoutMs:5000,async execute({artist,limit=2},ctx){
      const tracks=clean(await topSongs(artist,limit,options(ctx)),ctx);return tracks.length?{ok:true,data:tracks}:unavailable();
    }}
  ];
}
