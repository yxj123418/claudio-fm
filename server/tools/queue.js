/** Shared queue mutation boundary for HTTP, natural-language controls and agents.
 * Positions are 1-based in a revisioned snapshot; no audio transport is touched. */
const integer={type:'integer',minimum:1};
const fail=(code,message)=>({ok:false,error:{code,message}});
const snapshot=store=>({...store.getQueueSnapshot(),nowPlaying:store.getNowPlaying(),playbackRevision:store.getPlaybackRevision()});
export const getQueueTool={name:'get_queue',effect:'read',description:'读取真实待播队列、当前曲目及queueRevision。排序、移动、移除或清空前先读取，位置从1开始。',timeoutMs:1000,parameters:{type:'object',properties:{},additionalProperties:false},async execute(_,ctx){return {ok:true,data:snapshot(ctx.store)};}};
export const manageQueueTool={
 name:'manage_queue',effect:'playback',description:'仅编辑待播，不暂停或切换当前歌曲。先get_queue，再传expectedRevision。clear清空并暂停自动补队列直到下次点歌；remove移除；move移动；reorder完整位置排列；sort按title/artist/duration排序；reverse倒序。位置从1开始。',timeoutMs:1500,
 parameters:{type:'object',required:['action','expectedRevision'],additionalProperties:false,properties:{action:{type:'string',enum:['clear','remove','move','reorder','sort','reverse']},expectedRevision:{type:'integer',minimum:0},position:integer,trackId:{type:'string',minLength:1,maxLength:100},title:{type:'string',minLength:1,maxLength:500},to:integer,order:{type:'array',minItems:0,maxItems:1000,items:integer},by:{type:'string',enum:['title','artist','duration']},direction:{type:'string',enum:['asc','desc']}}},
 async execute(args,ctx){
  if(ctx.signal.aborted||ctx.valid?.()===false)return fail('cancelled','队列操作已取消。');
  const {store}=ctx,{action,expectedRevision}=args;
  if(expectedRevision!==store.getQueueRevision())return {...fail('queue_conflict','队列已变化，请刷新后再操作。'),data:snapshot(store)};
  const allowed={clear:[],remove:['position','trackId','title'],move:['position','trackId','title','to'],reorder:['order'],sort:['by','direction'],reverse:[]}[action];
  if(Object.keys(args).some(k=>!['action','expectedRevision',...allowed].includes(k)))return fail('invalid_arguments','此操作包含不适用的参数。');
  const queue=store.getQueue();let next=[...queue],reply='';
  if(action==='clear'){next=[];reply='已清空待播队列，当前歌曲继续播放；再次点歌后恢复自动续播。';}
  if(action==='remove'||action==='move'){
   const selectors=['position','trackId','title'].filter(k=>Object.hasOwn(args,k));
   if(selectors.length!==1)return fail('invalid_arguments','请用位置、曲目ID或完整歌名中的一种指定歌曲。');
   let index;
   if(selectors[0]==='position')index=args.position-1;
   else {const matches=queue.map((t,i)=>({t,i})).filter(({t})=>selectors[0]==='trackId'?t.id===args.trackId:String(t.title).toLocaleLowerCase()===args.title.toLocaleLowerCase());if(matches.length!==1)return fail('invalid_arguments',matches.length?'有同名歌曲，请指定队列位置。':'待播队列中找不到这首歌。');index=matches[0].i;}
   if(index<0||index>=queue.length)return fail('invalid_arguments','歌曲位置超出待播队列范围。');
   if(action==='move'&&(!Number.isInteger(args.to)||args.to<1||args.to>queue.length))return fail('invalid_arguments','目标位置超出待播队列范围。');
   const [track]=next.splice(index,1);
   if(action==='move'){next.splice(args.to-1,0,track);reply='已将《'+track.title+'》移到待播第'+args.to+'首。';}
   else reply='已从待播队列移除《'+track.title+'》。';
  }
  if(action==='reorder'){
   if(!Array.isArray(args.order)||args.order.length!==queue.length||new Set(args.order).size!==queue.length||args.order.some(n=>n<1||n>queue.length))return fail('invalid_arguments','排序必须恰好包含当前队列的每个位置，不能遗漏或重复。');
   next=args.order.map(n=>queue[n-1]);reply='已按指定顺序排列待播队列。';
  }
  if(action==='sort'){
   if(!args.by)return fail('invalid_arguments','请选择按歌名、歌手或时长排序。');
   const sign=args.direction==='desc'?-1:1;
   const duration=t=>Number(t.durationSec??t.duration)||0;
   next.sort((a,b)=>sign*(args.by==='duration'?duration(a)-duration(b):String(a[args.by]||'').localeCompare(String(b[args.by]||''),'zh-CN',{numeric:true,sensitivity:'base'})));
   reply='已按'+({title:'歌名',artist:'歌手',duration:'时长'}[args.by])+(sign===1?'升序':'降序')+'排列待播队列。';
  }
  if(action==='reverse'){next.reverse();reply='已倒序排列待播队列。';}
  // A user's explicit order must not be changed by automatic diversity pruning.
  if(['move','reorder','sort','reverse'].includes(action))next=next.map(t=>({...t,radioAuto:false}));
  if(ctx.playbackValid?.()===false)return fail('cancelled','播放状态已变更。');
  store.setQueue(next,{refillBlocked:action==='clear'||!next.length||store.isQueueRefillBlocked()});
  store.clearPendingSuggestion();ctx.onInteraction?.();
  const data=snapshot(store);ctx.broadcast('queue_updated',store.getQueueSnapshot());
  ctx.onCommitted?.();return {ok:true,data:{...data,reply}};
 }
};
