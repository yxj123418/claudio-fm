// Native Function Calling fixtures. Plans are explicitly supplied by each test;
// this helper does not classify user input or choose a production action.
export const nativeTools=(...items)=>({role:'assistant',content:null,tool_calls:items.map(([name,args],i)=>({id:'native-'+i,type:'function',function:{name,arguments:JSON.stringify(args)}}))});
export const nativeSay=(say,requires=[])=>({role:'assistant',content:JSON.stringify({requires,say})});
export const nativeResults=body=>body.messages.filter(m=>m.role==='tool').map(m=>JSON.parse(m.content));
export function mockNativeAgent(t,{respond,transport=async()=>new Response('ID3fixture',{headers:{'Content-Type':'audio/mpeg'}})}={}){
 const requests=[];
 t.mock.method(globalThis,'fetch',async(url,options)=>{
  if(!String(url).includes('chat/completions'))return transport(url,options);
  const body=JSON.parse(options.body);requests.push(body);
  const message=body.tools?await respond(body):{content:'{"requiresAction":false}'};
  return Response.json({choices:[{message:{role:'assistant',...message}}]});
 });return requests;
}
export function musicPlan({query,tool='netease_search_tracks',mode='replace',limit=6,selection='automatic',args={}}={}){
 return body=>{
  const results=nativeResults(body);
  if(!results.length)return nativeTools([tool,{...(tool==='netease_search_playlists'?{keyword:query}:{query,excludeRecent:true}),limit,...args}]);
  const first=results[0];if(!first.ok)return nativeSay(first.error.message);
  const tracks=Array.isArray(first.data)?first.data:first.data.tracks;
  if(results.length===1){const effect=mode==='stage'?'stage_candidates':mode==='next'?'playback_queue_next':'playback_replace_and_play';return nativeTools([effect,{tracks:tracks.slice(0,limit).map(({id})=>({id})),...(mode==='stage'?{label:query,reason:'exploration'}:mode==='replace'?{reason:'explicit request'}:{}),...(mode!=='stage'?{selection}:{})}]);}
  const last=results.at(-1);return last.ok?nativeSay('已核实：'+tracks.map(t=>t.title+' — '+t.artist).join('、'),[mode==='stage'?'stage':'playback']):nativeSay(last.error.message);
 };
}
