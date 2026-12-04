import {textSchema,limitSchema} from './registry.js';
import {searchNeteaseTracks,searchNeteaseLyrics,searchNeteasePlaylist,getNeteaseArtistTopSongs,getNeteaseCharts,getNeteaseChartTracks,getNeteaseNewTracks} from '../adapters/netease.js';
import {matchesMusicConstraints} from '../track-match.js';
export const stringList={type:'array',maxItems:20,items:{type:'string',minLength:1,maxLength:160}};
export const objectSchema=(properties,required=[])=>({type:'object',properties,required,additionalProperties:false});
export const constraintSchema=objectSchema(Object.fromEntries(['queryTerms','mustMatchKeywords','exclude_artists','exclude_titles','exclude_genres'].map(k=>[k,stringList])));
export const verifiedTracks=(rows,ctx,keywords=[])=>rows.filter(t=>t?.source==='ncm'&&/^ncm:\d{1,20}$/.test(t.id)&&t.url==='/api/music/stream/ncm/'+t.id.slice(4)&&!t.preview&&matchesMusicConstraints(t,ctx.constraints||{})&&keywords.every(k=>[t.title,t.artist,t.album,t.lyricExcerpt].join(' ').normalize('NFKC').toLocaleLowerCase().includes(k.normalize('NFKC').toLocaleLowerCase())));
export function createExplorationTools(overrides={}){
 const search=overrides.search||searchNeteaseTracks,lyrics=overrides.lyrics||searchNeteaseLyrics,playlist=overrides.playlist||searchNeteasePlaylist,artist=overrides.topSongs||getNeteaseArtistTopSongs;
 const tool=(name,description,parameters,lookup)=>({name,effect:'read',catalogue:true,description,parameters,timeoutMs:18000,async execute(args,ctx){
  const focus=ctx.store.getSessionFocus?.(),constraints={...focus?.requiredConstraints,...ctx.constraints};
  for(const key of ['exclude_artists','exclude_titles','exclude_genres'])constraints[key]=[...new Set([...(focus?.requiredConstraints?.[key]||[]),...(ctx.constraints?.[key]||[])])];
  const excludeRecent=args.excludeRecent===true||ctx.automatic;
  const options={...ctx.musicOptions,...constraints,...(excludeRecent?{excludeTracks:[...ctx.store.getPlayHistory(),ctx.store.getNowPlaying(),...ctx.store.getQueue()].filter(Boolean)}:{}),signal:ctx.signal};
  const result=await lookup(args,options,ctx),raw=Array.isArray(result)?result:result?.tracks||[];
  const tracks=verifiedTracks(raw,{constraints},[...(constraints.mustMatchKeywords||[]),...(args.mustMatchKeywords||[])]);
  const data=Array.isArray(result)?tracks:{...result,tracks};
  return tracks.length?{ok:true,data,meta:{source:'netease',fetchedAt:new Date().toISOString()}}:{ok:false,error:{code:'not_found',message:'本次检索未取得符合约束的完整可播曲目；可以换检索词或接口重试。'},meta:{catalogueHits:raw.length}};
 }});
 const effective=(query,ctx)=>[query,...(ctx.store.getSessionFocus?.().requiredConstraints.queryTerms||[])].filter(Boolean).filter((v,i,a)=>a.indexOf(v)===i).join(' ');
 return [
 tool('netease_search_tracks','只读、零打断。检索单曲并验证完整可播源；mustMatchKeywords为必须出现在曲目元数据中的词。未找到可改词或改用歌词/歌单。',objectSchema({query:textSchema,artist:textSchema,excludeRecent:{type:'boolean'},mustMatchKeywords:stringList,limit:limitSchema},['query']),(a,o,c)=>search(effective(a.query,c),a.limit||6,null,{...o,artist:a.artist||''})),
 tool('netease_search_lyrics','只读、零打断。歌词片段溯源：type=1006，兼容回退单曲检索。',objectSchema({lyricsQuery:textSchema,limit:limitSchema},['lyricsQuery']),(a,o,c)=>lyrics(effective(a.lyricsQuery,c),a.limit||6,o)),
 tool('netease_search_playlists','只读、零打断。按主题/风格搜索歌单并取得真实可播歌曲。',objectSchema({keyword:textSchema,limit:limitSchema},['keyword']),(a,o,c)=>playlist(effective(a.keyword,c),a.limit||8,o)),
 tool('netease_artist_tracks','只读、零打断。查询歌手或乐队的真实代表作。',objectSchema({artist:textSchema,limit:limitSchema},['artist']),(a,o)=>artist(a.artist,a.limit||6,o)),
 {name:'netease_get_charts',effect:'read',description:'读取网易云当前榜单目录及上游更新时间，不是秒级实时榜。',timeoutMs:10000,parameters:objectSchema({}),async execute(){return {ok:true,data:await (overrides.charts||getNeteaseCharts)()};}},
 tool('netease_chart_tracks','按榜单目录中的id读取当前榜单可播歌曲及更新时间。',objectSchema({id:textSchema,limit:limitSchema},['id']),(a,o)=>(overrides.chartTracks||getNeteaseChartTracks)(a.id,a.limit||8,o)),
 tool('netease_new_tracks','读取网易云新歌速递。type:全部0、华语7、欧美96、日本8、韩国16。返回抓取时间，不捏造发布日期。',objectSchema({type:{type:'integer',enum:[0,7,96,8,16]},limit:limitSchema}),(a,o)=>(overrides.newTracks||getNeteaseNewTracks)(a.type||0,a.limit||8,o))
 ];
}
