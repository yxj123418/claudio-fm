// Internal work limits are independent of API balance/token quotas. A final
// answer gets its own reserved turn; it must never execute another tool.
export function agentLimits(maxSteps=6){
 const workRounds=Number.isFinite(maxSteps)?Math.min(8,Math.max(1,Math.floor(maxSteps))):6;
 return {workRounds,modelTurns:workRounds+1,toolsPerTurn:8,totalTools:24};
}
const song=t=>[t.title,t.artist].filter(Boolean).join(' — ').replace(/[\r\n]+/g,' ').slice(0,90);

// Describe only current, successful receipts. No new model call, inferred song,
// playback action, or old candidate set is used to invent a successful outcome.
export function describeToolOutcome({executedTools,store}){
 const successful=executedTools.filter(t=>t.ok),parts=[];
 const playback=successful.filter(t=>t.effect==='playback');
 for(const result of playback.slice(-3))if(result.data?.reply&&!parts.includes(result.data.reply))parts.push(result.data.reply);
 const pending=store.getPendingCandidates?.();
 const staged=pending&&successful.some(t=>t.effect==='stage'&&t.data?.id===pending.id)?pending:null;
 if(staged){parts.push('已找到并暂存 '+staged.tracks.length+' 首核实过的候选：'+staged.tracks.slice(0,5).map(song).join('；')+'。可确认后播放。');}
 else {
  const selection=playback.filter(t=>['playback_replace_and_play','playback_queue_next','control_player'].includes(t.name)).at(-1);
  if(selection){
   const current=store.getNowPlaying(),queue=store.getQueue();
   if(current)parts.push('当前曲目：'+song(current)+'。');
   if(queue.length)parts.push('待播 '+queue.length+' 首。');
  }
 }
 if(successful.some(t=>t.effect==='memory'&&t.data?.recorded))parts.push('本轮明确表达的偏好已保存。');
 const useful=!!staged||playback.length>0;
 parts.push(useful?'回复整理未完成，以上是实际已完成的结果。':'本次未能完成推荐，请稍后重试；没有为此执行新的播放操作。');
 return {text:parts.join('\n'),useful};
}
