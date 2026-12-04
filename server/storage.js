import fs from 'node:fs';
import path from 'node:path';
import {config} from './config.js';
const MB=1024*1024,DAY=86400000;
const CACHE_CATEGORIES=['tts','photos','voice'];
const within=(root,file)=>{const r=path.relative(root,file);return r!==''&&!r.startsWith('..'+path.sep)&&r!=='..'&&!path.isAbsolute(r)};
export function assertNoLinks(file){
  let cursor=path.resolve(file);for(;;){try{if(fs.lstatSync(cursor).isSymbolicLink())throw new Error('不处理符号链接或目录联接')}catch(error){if(error.code!=='ENOENT')throw error}const parent=path.dirname(cursor);if(parent===cursor)break;cursor=parent}
}
export class ManagedCache {
  constructor(root,{dataDir,pattern,maxBytes=256*MB,days=14}={}){this.root=path.resolve(root);this.dataDir=path.resolve(dataDir);this.pattern=pattern;this.maxBytes=maxBytes;this.days=days;this.pins=new Map()}
  guard(){if(!within(this.dataDir,this.root)||!within(path.join(this.dataDir,'cache'),this.root))throw new Error('自定义外部缓存不自动清理');assertNoLinks(this.root)}
  file(name){assertNoLinks(this.root);if(typeof name!=='string'||!this.pattern.test(name)||path.basename(name)!==name)throw new Error('无效缓存文件');const file=path.join(this.root,name);assertNoLinks(file);if(fs.existsSync(file)&&(!fs.statSync(file).isFile()||fs.statSync(file).nlink!==1))throw new Error('不处理共享链接或非普通文件');return file}
  pin(name,ms=90000){this.file(name);for(const [key,until]of this.pins)if(until<=Date.now())this.pins.delete(key);this.pins.set(name,Date.now()+ms)}
  pinned(name){const until=this.pins.get(name)||0;if(until<=Date.now()){this.pins.delete(name);return false}return true}
  read(name){const file=this.file(name);if(!fs.existsSync(file))return null;this.pin(name);const bytes=fs.readFileSync(file);const now=new Date();fs.utimesSync(file,now,now);return bytes}
  put(name,bytes){const file=this.file(name);assertNoLinks(this.root);fs.mkdirSync(this.root,{recursive:true});this.pin(name);fs.writeFileSync(file,bytes);if(this.auto!==false){try{this.prune()}catch{/* never prune external custom paths */}}return file}
  list(){this.guard();if(!fs.existsSync(this.root))return [];const list=[];for(const entry of fs.readdirSync(this.root,{withFileTypes:true})){if(!entry.isFile()||!this.pattern.test(entry.name))continue;try{const file=this.file(entry.name),stat=fs.statSync(file);list.push({name:entry.name,size:stat.size,mtime:stat.mtimeMs,ino:stat.ino,pinned:this.pinned(entry.name)})}catch{/* unsafe entries remain untouched */}}return list.sort((a,b)=>a.mtime-b.mtime)}
  remove(snapshot){this.guard();const file=this.file(snapshot.name),stat=fs.statSync(file);if(this.pinned(snapshot.name)||stat.ino!==snapshot.ino||stat.size!==snapshot.size||stat.mtimeMs!==snapshot.mtime)return false;fs.unlinkSync(file);return true}
  prune(){const files=this.list();let bytes=files.reduce((sum,f)=>sum+f.size,0),removed=0;for(const file of files){if(file.pinned)continue;if(Date.now()-file.mtime<this.days*DAY&&bytes<=this.maxBytes)continue;if(this.remove(file)){bytes-=file.size;removed++}}return {removed,bytes}}
  stats(){try{const files=this.list();return {bytes:files.reduce((sum,f)=>sum+f.size,0),files:files.length,pinned:files.filter(f=>f.pinned).length,maxBytes:this.maxBytes}}catch(error){return {bytes:0,files:0,pinned:0,maxBytes:this.maxBytes,error:error.message}}}
}
export class StorageManager {
  constructor(dataDir,ttsDir=path.join(dataDir,'cache','tts')){
    this.dataDir=dataDir;this.policyPath=path.join(dataDir,'cache-policy.json');this.clearing=false;this.policy={auto:true,ttsMB:256,photosMB:128,days:14};
    assertNoLinks(this.policyPath);try{this.policy=this.validate({...this.policy,...JSON.parse(fs.readFileSync(this.policyPath,'utf8'))})}catch(error){if(error.code!=='ENOENT')this.policyWarning='缓存设置无效，使用默认策略'}
    this.tts=new ManagedCache(ttsDir,{dataDir,pattern:/^[a-f0-9]{16}\.(?:mp3|wav|ogg|flac|m4a)$/});
    this.photos=new ManagedCache(path.join(dataDir,'cache','photos'),{dataDir,pattern:/^[a-f0-9]{64}\.jpg$/});
    this.voice=new ManagedCache(path.join(dataDir,'cache','voice'),{dataDir,pattern:/^[a-f0-9]{32}\.wav$/,maxBytes:32*MB,days:1});this.apply();
  }
  validate(p){if(typeof p.auto!=='boolean'||!Number.isInteger(p.ttsMB)||p.ttsMB<32||p.ttsMB>1024||!Number.isInteger(p.photosMB)||p.photosMB<16||p.photosMB>512||!Number.isInteger(p.days)||p.days<1||p.days>90)throw Object.assign(new Error('缓存策略超出范围'),{status:400});return {auto:p.auto,ttsMB:p.ttsMB,photosMB:p.photosMB,days:p.days}}
  apply(){this.tts.maxBytes=this.policy.ttsMB*MB;this.photos.maxBytes=this.policy.photosMB*MB;this.tts.days=this.photos.days=this.policy.days;for(const key of ['tts','photos','voice'])this[key].auto=this.policy.auto}
  savePolicy(patch){const policy=this.validate({...this.policy,...patch});assertNoLinks(this.policyPath);fs.mkdirSync(this.dataDir,{recursive:true});fs.writeFileSync(this.policyPath,JSON.stringify(policy,null,2));this.policy=policy;this.apply();return policy}
  stats(){return {policy:this.policy,warning:this.policyWarning||'',categories:Object.fromEntries(['tts','photos','voice'].map(key=>[key,this[key].stats()])),protected:['历史会话','长期记忆','偏好与登录凭据','相册原图','本地音乐']}}
  maintain(){if(!this.policy.auto)return;for(const key of ['tts','photos','voice'])try{this[key].prune()}catch{/* unsafe custom caches are never forced */}}
  async clear({clearBrowserCache}={}){
    if(this.clearing)throw Object.assign(new Error('缓存正在清理，请稍候'),{status:409});
    this.clearing=true;
    try{
      // Fixed app-managed scope. Snapshot every category before deleting anything.
      const files=CACHE_CATEGORIES.flatMap(category=>this[category].list().map(file=>({...file,category})));
      let removed=0,bytes=0,skipped=0;const errors=[];
      for(const file of files){
        try{if(this[file.category].remove(file)){removed++;bytes+=file.size}else skipped++}
        catch(error){if(error.code==='ENOENT'){skipped++;continue}errors.push(error.message);break}
      }
      let browser=false;
      // HTTP cache only: never cookies, localStorage, configuration or conversation data.
      if(!errors.length&&clearBrowserCache){try{await clearBrowserCache();browser=true}catch(error){errors.push('浏览器缓存清理失败：'+error.message)}}
      return {removed,bytes,skipped,errors,browser};
    }finally{this.clearing=false}
  }
}
export const storage=new StorageManager(config.paths.dataDir,config.paths.ttsCacheDir);

export function ttsCache(){storage.tts.root=path.resolve(config.paths.ttsCacheDir);return storage.tts}
