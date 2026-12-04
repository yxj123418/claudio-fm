const el=id=>document.getElementById(id);
const bytes=n=>n>=1048576?(n/1048576).toFixed(1)+' MB':n>=1024?(n/1024).toFixed(1)+' KB':n+' B';
const node=(tag,text,className)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;if(className)n.className=className;return n};
async function request(url,body,method='POST'){const response=await fetch(url,body===undefined?undefined:{method,headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});const data=await response.json();if(!response.ok)throw new Error(data.error||'操作失败');return data}
export class LibrarySettings {
  constructor(){
    this.memoryOffset=0;this.memoryLoad=0;this.selectedMemory=null;this.deletingMemory=false;
    for(const section of document.querySelectorAll('.library-section')){for(const name of ['input','change'])section.addEventListener(name,event=>event.stopPropagation());section.addEventListener('toggle',()=>{if(section.open)this.run(section.id==='settings-album'?'album':section.id==='settings-memory'?'memory':'cache',()=>section.id==='settings-album'?this.loadAlbum():section.id==='settings-memory'?this.loadMemory():this.loadStorage())})}
    const bind=(id,scope,callback)=>el(id).addEventListener('click',event=>this.run(scope,callback,event.currentTarget));
    bind('album-add-files','album',()=>this.importAlbum('files'));bind('album-add-folder','album',()=>this.importAlbum('folder'));bind('album-save','album',()=>this.saveAlbum());
    bind('memory-search','memory',()=>{this.memoryOffset=0;return this.loadMemory()});bind('memory-prev','memory',()=>{this.memoryOffset=Math.max(0,this.memoryOffset-40);return this.loadMemory()});bind('memory-next','memory',()=>{this.memoryOffset+=40;return this.loadMemory()});
    bind('memory-delete','memory',()=>this.deleteMemory(false));bind('memory-clear','memory',()=>this.deleteMemory(true));
    window.addEventListener('claudio-memory-updated',()=>{if(el('settings-memory').open&&!this.deletingMemory)this.run('memory',()=>this.loadMemory())});
    el('memory-query').addEventListener('keydown',event=>{if(event.key==='Enter'){event.preventDefault();el('memory-search').click()}});
    bind('cache-save','cache',()=>this.savePolicy());bind('cache-clear','cache',()=>this.clear());
  }
  status(scope,text,error=false){const target=el(scope==='memory'?'memory-summary':scope+'-status');target.textContent=text;target.dataset.error=String(error)}
  async run(scope,action,button){if(button)button.disabled=true;try{await action()}catch(error){this.status(scope,error.message,true)}finally{if(button?.id==='memory-delete')button.disabled=this.deletingMemory||!this.selectedMemory;else if(button?.id==='memory-clear')button.disabled=this.deletingMemory||!this.memoryData?.summary.memoryCount;else if(button&&!['memory-next','memory-prev'].includes(button.id))button.disabled=false}}
  notifyAlbum(){window.dispatchEvent(new Event('claudio-album-updated'))}
  async loadAlbum(){this.album=await request('/api/album');this.renderAlbum()}
  renderAlbum(){const {options:o,items}=this.album;for(const name of ['enabled','cycle','paused'])el('album-'+name).checked=o[name];el('album-mode').value=o.mode;el('album-interval').value=o.intervalSec;
    el('album-add-files').disabled=el('album-add-folder').disabled=this.album.desktopAvailable===false;this.status('album',items.length?`${items.length} 张照片 · 原图仍在原位置`:'尚未选择照片，当前使用默认场景');const list=el('album-list');list.replaceChildren();
    items.forEach((item,index)=>{const row=node('div',undefined,'album-item');row.dataset.id=item.id;const image=node('img');image.alt='';image.loading='lazy';if(item.available)image.src=item.url;const name=node('span',item.name+(item.available?'':'（原图不可用）'),'album-name');row.append(image,name);
      const button=(text,label,action,disabled=false)=>{const b=node('button',text,'hud-btn');b.type='button';b.setAttribute('aria-label',label+' '+item.name);b.disabled=disabled;b.addEventListener('click',()=>this.run('album',action,b));row.append(b)};
      button(o.selectedId===item.id?'当前':'显示','显示照片',async()=>{this.album={...this.album,...await request('/api/album',{options:{selectedId:item.id,enabled:true}})};this.renderAlbum();this.notifyAlbum()},!item.available);
      button('↑','上移照片',()=>this.reorder(index,-1),index===0);button('↓','下移照片',()=>this.reorder(index,1),index===items.length-1);
      button('移出','从相册移出但不删除原图',async()=>{this.album={...this.album,...await request('/api/album',{removeId:item.id})};this.renderAlbum();this.notifyAlbum()});list.append(row)});
  }
  async reorder(index,step){const order=this.album.items.map(i=>i.id);[order[index],order[index+step]]=[order[index+step],order[index]];this.album={...this.album,...await request('/api/album',{order})};this.renderAlbum();this.notifyAlbum()}
  async importAlbum(mode){const data=await request('/api/album/import',{mode});await this.loadAlbum();this.status('album',`新增 ${data.added} 张，跳过 ${data.skipped} 张（重复、不支持或超出上限）`);this.notifyAlbum()}
  async saveAlbum(){const options={enabled:el('album-enabled').checked,cycle:el('album-cycle').checked,paused:el('album-paused').checked,mode:el('album-mode').value,intervalSec:Number(el('album-interval').value)};this.album={...this.album,...await request('/api/album',{options})};this.renderAlbum();this.status('album','相册设置已保存');this.notifyAlbum()}
  async loadMemory(){
    const serial=++this.memoryLoad,query=new URLSearchParams({offset:String(this.memoryOffset),q:el('memory-query').value,type:el('memory-type').value});
    const data=await request('/api/memory?'+query);if(serial!==this.memoryLoad)return;
    if(this.memoryOffset>0&&!data.items.length){this.memoryOffset=0;return this.loadMemory()}
    this.memoryData=data;this.selectedMemory=null;el('memory-delete').disabled=true;
    this.status('memory',`有效事实 ${data.summary.facts} 条 · 喜欢 ${data.summary.likedTracks} 首 · 旧偏好 ${data.summary.tasteNotes} 条`+(data.learning.error?' · '+data.learning.error:!data.learning.configured?' · 配置 AI 后自动整理':data.learning.pending?' · 正在后台整理…':''));
    const list=el('memory-list');list.replaceChildren();
    const labels={nickname:'称呼',routine:'习惯作息',hobby:'兴趣爱好',music_like:'音乐喜好',music_dislike:'音乐雷区',companion:'陪伴方式',emotion:'近期情绪',legacy:'待整理旧偏好',liked_track:'喜欢的歌曲'};
    for(const item of data.items){
      const row=node('label',undefined,'memory-item memory-selectable'),radio=node('input');radio.type='radio';radio.name='personal-memory';radio.value=item.id;radio.setAttribute('aria-label','选择记忆：'+item.value);
      radio.addEventListener('change',()=>{this.selectedMemory=item;el('memory-delete').disabled=this.deletingMemory});
      const body=node('div'),date=item.updatedAt?new Date(item.updatedAt).toLocaleDateString('zh-CN'):'';
      body.append(node('div',(labels[item.category]||'记忆')+(date?' · '+date:'')+(item.expired?' · 已过期，不再影响对话':''),'memory-meta'));
      body.append(node('div',item.value));if(item.category==='legacy')body.append(node('p','旧版本保存的原文，不是已整理的事实。','hint'));
      row.append(radio,body);list.append(row);
    }
    if(!data.items.length)list.append(node('p','还没有匹配的记忆。聊聊你的习惯、爱好或听歌偏好，我会在后台整理。','hint'));
    el('memory-prev').disabled=this.memoryOffset===0;el('memory-next').disabled=this.memoryOffset+40>=data.total;el('memory-clear').disabled=data.summary.memoryCount===0;
    el('memory-page').textContent=`${data.total?this.memoryOffset+1:0}–${Math.min(this.memoryOffset+40,data.total)} / ${data.total}`;
  }
  async deleteMemory(all){
    if(this.deletingMemory||!this.memoryData||(!all&&!this.selectedMemory))return;
    const selected=this.selectedMemory,revision=this.memoryData.revision;
    const message=all?'永久清空全部长期记忆（含旧偏好和本机喜欢）？':'永久删除这条记忆？\n“'+selected.value+'”';
    if(!window.confirm(message+'\n无法撤销，也不能从回收站恢复。历史对话、播放历史、手写设定保留；进行中的建档会停止。'))return;
    this.deletingMemory=true;el('memory-delete').disabled=true;el('memory-clear').disabled=true;
    try{
      await request('/api/memory',{all,id:all?undefined:selected.id,revision,confirmed:true},'DELETE');
      await this.loadMemory();this.status('memory',all?'长期记忆已清空，历史对话保持不变。':'该条记忆已永久删除，其他记忆和历史对话保持不变。');
    }catch(error){await this.loadMemory();throw error}
    finally{this.deletingMemory=false}
  }
  async loadStorage(){
    const data=await request('/api/storage');this.storage=data;
    const caches=Object.values(data.categories),total=caches.reduce((sum,item)=>sum+item.bytes,0)+data.browser.bytes,pinned=caches.reduce((sum,item)=>sum+item.pinned,0);
    el('storage-usage').textContent='当前缓存 '+bytes(total)+(pinned?' · '+pinned+' 个使用中，将保留':'');
    el('cache-auto').checked=data.policy.auto;el('cache-tts').value=data.policy.ttsMB;el('cache-photos').value=data.policy.photosMB;el('cache-days').value=data.policy.days;
  }
  async savePolicy(){await request('/api/storage/policy',{auto:el('cache-auto').checked,ttsMB:Number(el('cache-tts').value),photosMB:Number(el('cache-photos').value),days:Number(el('cache-days').value)});await this.loadStorage();this.status('cache','自动清理设置已保存，历史会话和长期记忆不受影响')}
  async clear(){
    if(this.clearing)return;
    this.clearing=true;const button=el('cache-clear');button.disabled=true;button.textContent='正在清理…';button.setAttribute('aria-busy','true');this.status('cache','正在清理闲置缓存…');
    try{
      const data=await request('/api/storage/clear',{});
      const result='已清理 '+data.removed+' 个缓存文件（'+bytes(data.bytes)+'）'+(data.skipped?'，保留 '+data.skipped+' 个使用中或已变更文件':'')+(data.browser?'；浏览器缓存已清理':'')+(data.errors.length?'；部分清理未完成：'+data.errors.join('；'):'')+'。历史会话和长期记忆已保留。';
      // A failed usage refresh must not turn a completed cleanup into a failed action.
      let refreshFailed=false;try{await this.loadStorage()}catch{refreshFailed=true}
      this.status('cache',result+(refreshFailed?' 占用统计暂未更新，重新展开即可刷新。':''),!!data.errors.length);
    }finally{this.clearing=false;button.disabled=false;button.textContent='一键清理缓存';button.removeAttribute('aria-busy')}
  }
}
