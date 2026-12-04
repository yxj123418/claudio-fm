import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {assertNoLinks} from './storage.js';
export function photoDimensions(bytes){
  let width=0,height=0;
  if(bytes.length>=24&&bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))){width=bytes.readUInt32BE(16);height=bytes.readUInt32BE(20)}
  else if(bytes[0]===255&&bytes[1]===216){let i=2;while(i+4<=bytes.length){if(bytes[i++]!==255)break;while(bytes[i]===255)i++;const marker=bytes[i++];if(marker===217||marker===218)break;if(marker===1||(marker>=208&&marker<=215))continue;const length=bytes.readUInt16BE(i);if(length<2||i+length>bytes.length)break;if([192,193,194,195,197,198,199,201,202,203,205,206,207].includes(marker)&&length>=7){height=bytes.readUInt16BE(i+3);width=bytes.readUInt16BE(i+5);break}i+=length}}
  if(!width||!height||width*height>40000000)throw new Error('图片格式无效或超过 4000 万像素，请先缩小');return {width,height};
}
const defaults={enabled:false,cycle:true,mode:'ordered',intervalSec:30,paused:false,selectedId:null};
export class AlbumStore {
  constructor(dataDir,cache){this.file=path.join(dataDir,'album.json');this.cache=cache;this.pending=new Map();this.data={options:{...defaults},items:[]};assertNoLinks(this.file);if(fs.existsSync(this.file)){const data=JSON.parse(fs.readFileSync(this.file,'utf8'));this.data={options:{...defaults,...data.options},items:Array.isArray(data.items)?data.items:[]}}}
  save(){assertNoLinks(this.file);fs.mkdirSync(path.dirname(this.file),{recursive:true});const temp=this.file+'.tmp';assertNoLinks(temp);fs.writeFileSync(temp,JSON.stringify(this.data,null,2));fs.renameSync(temp,this.file)}
  available(item){try{assertNoLinks(item.path);const s=fs.statSync(item.path);return s.isFile()&&s.size>0&&s.size<=20*1024*1024}catch{return false}}
  public(){return {options:{...this.data.options},items:this.data.items.map(item=>({id:item.id,name:item.name,available:this.available(item),url:'/api/album/image/'+item.id})),limit:200}}
  add(paths){let added=0,skipped=0;const known=new Set(this.data.items.map(i=>i.path.toLocaleLowerCase()));for(const input of paths){try{assertNoLinks(input);const original=fs.realpathSync(input);const item={id:crypto.randomUUID(),path:original,name:path.basename(original)};if(!/\.(?:png|jpe?g)$/i.test(original)||!this.available(item)||known.has(original.toLocaleLowerCase())||this.data.items.length>=200){skipped++;continue}this.data.items.push(item);known.add(original.toLocaleLowerCase());added++}catch{skipped++}}
    if(added){this.data.options.enabled=true;this.data.options.selectedId ||= this.data.items[0]?.id;this.save()}return {...this.public(),added,skipped};
  }
  update(patch={}){const previous=this.data;this.data=structuredClone(previous);try{return this.applyUpdate(patch)}catch(error){this.data=previous;throw error}}
  applyUpdate({options,removeId,order}={}){
    if(options){const next={...this.data.options};for(const key of ['enabled','cycle','paused'])if(key in options){if(typeof options[key]!=='boolean')throw new Error('相册选项无效');next[key]=options[key]}
      if('mode'in options){if(!['ordered','shuffle'].includes(options.mode))throw new Error('轮播方式无效');next.mode=options.mode}
      if('intervalSec'in options){if(!Number.isInteger(options.intervalSec)||options.intervalSec<5||options.intervalSec>3600)throw new Error('轮播间隔应为 5–3600 秒');next.intervalSec=options.intervalSec}
      if('selectedId'in options){if(!this.data.items.some(item=>item.id===options.selectedId))throw new Error('照片不存在');next.selectedId=options.selectedId}this.data.options=next;
    }
    if(removeId){this.data.items=this.data.items.filter(i=>i.id!==removeId);if(this.data.options.selectedId===removeId)this.data.options.selectedId=this.data.items[0]?.id||null;if(!this.data.items.length)this.data.options.enabled=false}
    if(order){if(!Array.isArray(order)||order.length!==this.data.items.length||new Set(order).size!==order.length||order.some(id=>!this.data.items.some(i=>i.id===id)))throw new Error('照片排序无效');const map=new Map(this.data.items.map(i=>[i.id,i]));this.data.items=order.map(id=>map.get(id))}
    this.save();return this.public();
  }
  async image(id,decode){const item=this.data.items.find(i=>i.id===id);if(!item||!this.available(item))throw Object.assign(new Error('原图已移动、不可读或超过 20MB'),{status:404});
    const stat=fs.statSync(item.path),key=crypto.createHash('sha256').update(item.id+':'+stat.size+':'+stat.mtimeMs).digest('hex')+'.jpg';const cached=this.cache.read(key);if(cached)return cached;
    if(!decode)throw Object.assign(new Error('照片处理仅在桌面版可用'),{status:503});if(!this.pending.has(key))this.pending.set(key,(async()=>{const image=await decode(fs.readFileSync(item.path));if(!image?.length)throw new Error('图片解码失败');this.cache.put(key,image);return image})().finally(()=>this.pending.delete(key)));return this.pending.get(key);
  }
}
