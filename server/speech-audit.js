import {currentTrace,markElapsed} from './perf.js';

// Review a complete leading sentence while the main model is still producing.
// Nothing leaves the agent until the turn is known to contain no tool calls.
// At most two reviews: the leading sentence, and (only when needed) the full reply.
export function createSpeechAudit({assess,context,signal,valid=()=>true}={}){
 const jobs=new Map();let lead='',closed=false;
 const start=text=>{
  if(jobs.has(text))return jobs.get(text);
  const controller=new AbortController(),job={text,controller,settled:false,result:null};
  jobs.set(text,job);
  const trace=currentTrace();if(trace)markElapsed('t_speech_audit_start',trace.start,trace);
  job.promise=Promise.resolve().then(()=>assess({...context,text,signal:signal?AbortSignal.any([signal,controller.signal]):controller.signal}))
   .then(value=>({value}),error=>({error})).then(result=>{job.settled=true;job.result=result;return result;});
  return job;
 };
 const observe=(text,done=false)=>{
  if(closed||lead||!valid()||signal?.aborted)return;
  // Match the actual speech segmenter, not keywords or an intent classifier.
  const candidate=done?text:text.match(/^.{4,}?[。！？!?](?:[”’」』])?/u)?.[0];
  if(candidate){lead=candidate;start(lead);}
 };
 const review=async(text,{onApprovedPrefix=()=>{}}={})=>{
  if(closed)throw Object.assign(new Error('回复审核已取消。'),{code:'cancelled'});
  const full=start(text),prefix=lead&&text.startsWith(lead)?jobs.get(lead):null;
  if(prefix&&prefix!==full){
   await Promise.race([prefix.promise,full.promise]);
   // Prefer a completed full review. Never leak a prefix from a rejected full reply.
   if(!full.settled&&prefix.settled&&!prefix.result.error&&prefix.result.value?.requiresAction===false&&valid()&&!signal?.aborted){
    const trace=currentTrace();if(trace)markElapsed('t_speech_audit_prefix_ready',trace.start,trace);
    onApprovedPrefix(lead);
   }
  }
  const result=await full.promise;
  if(result.error)throw result.error;
  if(typeof result.value?.requiresAction!=='boolean')throw new Error('无效的回复审核结果');
  const trace=currentTrace();if(trace)markElapsed('t_speech_audit_ready',trace.start,trace);
  return result.value;
 };
 const cancel=()=>{closed=true;for(const job of jobs.values())job.controller.abort();};
 return {observe,review,cancel};
}
