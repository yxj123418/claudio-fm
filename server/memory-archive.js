import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {legacyMemoryId} from './memory-facts.js';
// Not a cache: only explicit chat/memory deletion removes its matching records.
function* rawLines(file) {
  if(!fs.existsSync(file))return;
  const fd=fs.openSync(file,'r'),buffer=Buffer.alloc(65536);let pending=Buffer.alloc(0);
  try{let n;while((n=fs.readSync(fd,buffer,0,buffer.length,null))>0){pending=Buffer.concat([pending,buffer.subarray(0,n)]);let end;while((end=pending.indexOf(10))>=0){yield pending.subarray(0,end+1);pending=pending.subarray(end+1)}}if(pending.length)yield pending}finally{fs.closeSync(fd)}
}
function* records(file) {
  for(const line of rawLines(file)){try{if(line.toString('utf8').trim())yield JSON.parse(line.toString('utf8'))}catch{/* preserve damaged lines on disk */}}
}
const keyOf=(type,value)=>type+':'+(value.id||crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex'));
export class MemoryArchive {
  constructor(directory,seed={}){
    this.directory=directory;this.file=path.join(directory,'history.jsonl');this.marker=path.join(directory,'migration-v1.json');this.count=0;
    fs.mkdirSync(directory,{recursive:true});const pending=[];
    if(!fs.existsSync(this.marker))for(const [type,values]of Object.entries(seed))for(const value of values||[])pending.push({id:keyOf(type,value),type,value});
    pending.sort((a,b)=>Date.parse(a.value.at||a.value.createdAt||a.value.playedAt||0)-Date.parse(b.value.at||b.value.createdAt||b.value.playedAt||0));
    const seedIds=new Set(pending.map(x=>x.id)),existing=new Set();
    for(const item of records(this.file)){this.count++;if(seedIds.has(item.id))existing.add(item.id)}
    if(!fs.existsSync(this.marker)){for(const item of pending)if(!existing.has(item.id)){this.append(item.type,item.value,item.id);existing.add(item.id)}fs.writeFileSync(this.marker,JSON.stringify({version:1,migratedAt:new Date().toISOString()}),'utf8')}
  }
  append(type,value,id=keyOf(type,value)){
    fs.appendFileSync(this.file,'\n'+JSON.stringify({id,type,at:value.at||value.createdAt||value.playedAt||new Date().toISOString(),value})+'\n','utf8');this.count++;
  }
  page({offset=0,limit=40,query='',type=''}={}){
    offset=Math.max(0,Math.min(100000,Number(offset)||0));limit=Math.max(1,Math.min(100,Number(limit)||40));query=String(query).slice(0,100).toLocaleLowerCase();const tail=[];let total=0;
    for(const item of records(this.file)){if(type&&item.type!==type)continue;if(query&&!JSON.stringify(item.value).toLocaleLowerCase().includes(query))continue;total++;tail.push(item);if(tail.length>offset+limit)tail.shift()}
    return {items:tail.reverse().slice(offset,offset+limit),total,offset,limit};
  }
  removeMessages({id=null,all=false}={}) {
    if(!all&&(typeof id!=='string'||!id))throw new Error('请选择要删除的对话');
    const temporary=this.file+'.'+crypto.randomUUID()+'.tmp';let fd,removed=0,count=0;
    try{
      fd=fs.openSync(temporary,'wx');
      for(const line of rawLines(this.file)){
        let item;try{item=JSON.parse(line.toString('utf8'))}catch{}
        if(item?.type==='message'&&(all||item.value?.id===id)){removed++;continue}
        fs.writeSync(fd,line);if(item)count++;
      }
      fs.fsyncSync(fd);fs.closeSync(fd);fd=undefined;
      fs.renameSync(temporary,this.file);this.count=count;return removed;
    }finally{if(fd!==undefined)fs.closeSync(fd);if(fs.existsSync(temporary))fs.unlinkSync(temporary)}
  }
  removePersonalMemory({all=false,ids=[]}={}) {
    const wanted=new Set(ids),temporary=this.file+'.'+crypto.randomUUID()+'.tmp';let fd,count=0,removed=0;
    try {
      fd=fs.openSync(temporary,'wx');
      for(const line of rawLines(this.file)) {
        let item;try{item=JSON.parse(line.toString('utf8'))}catch{}
        if(item && ['taste','like'].includes(item.type) && (all||wanted.has(legacyMemoryId(item.type,item.value)))){removed++;continue}
        fs.writeSync(fd,line);if(item)count++;
      }
      fs.fsyncSync(fd);fs.closeSync(fd);fd=undefined;fs.renameSync(temporary,this.file);this.count=count;return removed;
    }finally{if(fd!==undefined)fs.closeSync(fd);if(fs.existsSync(temporary))fs.unlinkSync(temporary)}
  }
  summary(){return {historyRecords:this.count,historyBytes:fs.existsSync(this.file)?fs.statSync(this.file).size:0}}
}
