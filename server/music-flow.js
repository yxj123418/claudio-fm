import {AsyncLocalStorage} from 'node:async_hooks';
import {currentTrace} from './perf.js';
const scope=new AsyncLocalStorage();
export const currentMusicFlow=()=>scope.getStore();
export async function withMusicFlow(text,task){
 const flow={traceId:currentTrace()?.id||'',text:String(text).replace(/\s+/g,' ').slice(0,200),intent:'pending',llmPlayCount:null,neteaseHits:0,afterFilter:0,queries:[],wsEvents:[],errors:[],neteaseStages:[],status:'pending'};
 return scope.run(flow,async()=>{
  try{const result=await task();flow.intent=result?.intent||flow.intent;flow.status=result?.stale?'superseded':result?.musicSearch?(result.musicSearch.found?'played':'failed'):'no_music_requested';return result}
  catch(error){flow.status='failed';flow.errors.push(error?.code||'route_error');throw error}
  finally{console.info('[FLOW] '+JSON.stringify(flow.text)+' -> intent='+flow.intent+' -> llm_play_count='+flow.llmPlayCount+' -> netease_hits='+flow.neteaseHits+' -> after_filter='+flow.afterFilter+' -> ws_event_sent='+JSON.stringify(flow.wsEvents)+' '+JSON.stringify({traceId:flow.traceId,status:flow.status,queries:flow.queries,errors:flow.errors,llm:flow.llm,catalogue:flow.neteaseStages}));}
 });
}
export function recordMusicTool(name,args,result){
 const flow=currentMusicFlow();if(!flow||!['search_music','search_playlist','get_artist_top_songs'].includes(name))return;
 const rows=Array.isArray(result?.data)?result.data:result?.data?.tracks||[];
 flow.neteaseHits+=result?.meta?.catalogueHits??rows.length;
 flow.queries.push({tool:name,keyword:args.query||args.keyword||args.artist||'',ok:Boolean(result?.ok),hits:rows.length,error:result?.error?.code||null});
 if(!result?.ok)flow.errors.push(result?.error?.code||'tool_error');
}
export function recordMusicWs(type,payload){const flow=currentMusicFlow();if(flow&&['queue_replace','play_now','now_playing','queue_updated','service_error'].includes(type))flow.wsEvents.push({type,tracks:(payload?.queue?.length||0)+(payload?.nowPlaying?1:0),first:payload?.nowPlaying?.title||null});}
export function recordLlmMusicOutput(value,source='model'){const flow=currentMusicFlow();if(!flow)return;flow.llmPlayCount=Array.isArray(value?.play)?value.play.length:0;flow.llm={source,keys:Object.keys(value||{}).slice(0,20),playCount:flow.llmPlayCount,toolCalls:value?.tool_calls?.length||0,actionCount:value?.actions?.length||0};}

export function recordNeteaseStage(endpoint,raw,candidates,playable){const flow=currentMusicFlow();if(flow&&flow.neteaseStages.length<20)flow.neteaseStages.push({endpoint,raw,candidates,playable});}
