/** Edge-triggered low-water refill: coalesced, no local playlist wraparound. */
export function createQueueRefill({request,apply=()=>{},onError=()=>{},now=()=>Date.now(),retryMs=15000}){
 let pending=null,lastKey='',retryAt=0;
 return {async check({trackId,queueRevision,remaining,blocked=false,paused=false}){
  if(!trackId||remaining>1||blocked||paused)return false;
  const key=trackId+':'+queueRevision;if(pending||key===lastKey&&now()<retryAt)return false;
  lastKey=key;retryAt=now()+retryMs;
  pending=(async()=>{try{const result=await request();if(!result?.ok)throw new Error(result?.error?.message||'续播暂未就绪');apply(result);return true;}catch(error){onError(error);return false;}finally{pending=null;}})();return pending;
 }};
}
