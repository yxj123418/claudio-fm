/** Queue editing uses server snapshots only, never optimistic audio changes. */
export function createQueuePanel({root=document,fetchImpl=(...args)=>fetch(...args),onUpdate=()=>{}}={}){
 const byId=id=>root.getElementById(id),drawer=byId('queue-drawer'),clear=byId('queue-clear'),sort=byId('queue-sort'),status=byId('queue-status'),confirm=byId('queue-clear-confirm');
 let queue=[],revision=-1,refillBlocked=false,busy=false,epoch=0;
 const message=(text,error=false)=>{status.textContent=text;status.classList.toggle('error',error);};
 function controls(){clear.disabled=busy||!queue.length;sort.disabled=busy||queue.length<2;byId('queue-clear-yes').disabled=busy;byId('queue-clear-no').disabled=busy;drawer.setAttribute('aria-busy',String(busy));for(const button of drawer.querySelectorAll('button'))button.disabled=busy||button.dataset.edge==='true';}
 function render(next,meta={}){
  if(!Array.isArray(next))return false;
  // Unversioned events are compatibility hints, never replace a known snapshot.
  const incoming=Number.isInteger(meta.queueRevision)?meta.queueRevision:-1;
  if(revision>=0&&incoming<revision)return false;
  const changed=incoming!==revision;
  queue=next;revision=incoming;refillBlocked=meta.queueRefillBlocked===true;epoch++;
  if(changed){
   confirm.hidden=true;
   if(!busy)message(queue.length?'↑ ↓ 调整顺序，× 移除；不影响当前歌曲。':refillBlocked?'再次点歌后恢复自动续播。':'队列为空，可以先点歌。');
  }
  const active=root.activeElement?.dataset?.focusKey;
  drawer.replaceChildren();
  if(!queue.length){const empty=root.createElement('p');empty.className='hint queue-empty';empty.textContent=refillBlocked?'待播队列已清空。当前歌曲不受影响，再次点歌后恢复续播。':'队列还空着，和 Claudio 说说你想听什么。';drawer.append(empty);}
  queue.forEach((track,index)=>{
   const row=root.createElement('div');row.className='queue-item';row.dataset.trackId=track.id;
   const order=root.createElement('span');order.className='queue-index';order.textContent=String(index+1).padStart(2,'0');
   const info=root.createElement('div');info.className='queue-track';const title=root.createElement('strong');title.textContent=track.title;const artist=root.createElement('span');artist.textContent=track.artist||'未知歌手';info.append(title,artist);
   const actions=root.createElement('div');actions.className='queue-actions';
   for(const [action,label,symbol,edge] of [['up','上移','↑',index===0],['down','下移','↓',index===queue.length-1],['remove','移除','×',false]]){
    const button=root.createElement('button');button.type='button';button.className='queue-action';button.dataset.action=action;button.dataset.position=String(index+1);button.dataset.edge=String(edge);button.dataset.focusKey=track.id+':'+action;button.title=label+'：'+track.title;button.setAttribute('aria-label',label+'第'+(index+1)+'首 '+track.title);button.textContent=symbol;actions.append(button);
   }
   row.append(order,info,actions);drawer.append(row);
  });
  byId('queue-count').textContent=queue.length+' 首';controls();onUpdate(queue,{queueRevision:revision,queueRefillBlocked:refillBlocked});
  if(active){const target=[...drawer.querySelectorAll('button')].find(b=>b.dataset.focusKey===active&&!b.disabled);target?.focus({preventScroll:true});}
  return true;
 }
 async function refresh(){const response=await fetchImpl('/api/queue');const data=await response.json();if(!response.ok||!data.ok)throw new Error('队列刷新失败，请重试。');render(data.queue,data);}
 async function mutate(args){
  if(busy)return;busy=true;controls();message('正在更新待播队列…');
  try{
   if(revision<0)await refresh();
   const response=await fetchImpl('/api/queue',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...args,expectedRevision:revision})});
   const data=await response.json();
   if(data.queue)render(data.queue,data);
   if(!response.ok||!data.ok)throw new Error(data.error?.message||'队列操作失败，请重试。');
   confirm.hidden=true;message(data.reply||'待播队列已更新。');
  }catch(error){message(error.message||'连接失败，队列未改变。',true);try{await refresh();}catch{/* Keep the last snapshot and the failure visible. */}}
  finally{busy=false;controls();}
 }
 drawer.addEventListener('click',event=>{const button=event.target.closest('button[data-action]');if(!button||button.disabled)return;const position=Number(button.dataset.position);mutate(button.dataset.action==='remove'?{action:'remove',position}:{action:'move',position,to:position+(button.dataset.action==='up'?-1:1)});});
 clear.addEventListener('click',()=>{confirm.hidden=false;byId('queue-clear-no').focus();});
 byId('queue-clear-no').addEventListener('click',()=>{confirm.hidden=true;clear.focus();});
 byId('queue-clear-yes').addEventListener('click',()=>mutate({action:'clear'}));
 sort.addEventListener('change',()=>{const value=sort.value;sort.value='';if(value)mutate(value==='reverse'?{action:'reverse'}:{action:'sort',by:value});});
 return {render,refresh,get refillBlocked(){return refillBlocked},get revision(){return revision},get epoch(){return epoch},get head(){return queue[0]?.id||null}};
}
