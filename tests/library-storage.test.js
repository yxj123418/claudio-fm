import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
const root=fs.mkdtempSync(path.join(os.tmpdir(),'claudio-library-test-'));
process.env.CLAUDIO_DATA_DIR=root;process.env.CLAUDIO_ENV_PATH=path.join(root,'.env');process.env.STATE_DB_PATH=path.join(root,'state.json');
const {StateStore}=await import('../server/state.js');
const {StorageManager,ManagedCache}=await import('../server/storage.js');
const {AlbumStore}=await import('../server/albums.js');
const fresh=name=>{const p=path.join(root,name);fs.mkdirSync(p,{recursive:true});return p};
const name=i=>i.toString(16).padStart(16,'0')+'.mp3';
const sha=file=>crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
test('长期偏好、喜欢与历史不因上下文上限丢失，重启后仍可读取',()=>{
 const dir=fresh('memory'),file=path.join(dir,'state.json'),store=new StateStore(file);
 for(let i=0;i<85;i++){store.rememberTaste('偏好-'+i);store.likeTrack({id:'track-'+i,title:'歌曲-'+i})}
 for(let i=0;i<210;i++)store.addMessage({role:'user',text:'消息-'+i});
 assert.equal(store.getAgentMemory().tasteNotes.length,85);assert.equal(store.getAgentMemory().likedTracks.length,85);assert.equal(store.getAgentContext().tasteNotes.length,30);assert.equal(store.getAgentContext().likedTracks.length,60);assert.equal(store.data.messages.length,200);
 assert.equal(store.archive.page({type:'message'}).total,210);assert.equal(store.archive.page({query:'消息-0'}).items[0].value.text,'消息-0');
 const reloaded=new StateStore(file);assert.equal(reloaded.getAgentMemory().tasteNotes[0].text,'偏好-0');assert.equal(reloaded.archive.count,380);assert.equal(reloaded.archive.page({type:'message'}).total,210);
 assert.ok(reloaded.getAgentContext('偏好-0').tasteNotes.some(i=>i.text==='偏好-0'));
});
test('旧状态迁移只追加一次，原始记录和超长偏好保留',()=>{
 const dir=fresh('migration'),file=path.join(dir,'state.json');fs.writeFileSync(file,JSON.stringify({messages:[{id:'old',role:'user',text:'旧记录'}],agent:{tasteNotes:[{text:'旧偏好',at:'2026-01-01'}]}}));
 const first=new StateStore(file);first.rememberTaste('长'.repeat(500));const count=first.archive.count;const second=new StateStore(file);assert.equal(second.archive.count,count);assert.equal(second.getAgentMemory().tasteNotes[1].text.length,500);assert.equal(second.archive.page({query:'旧记录'}).total,1);
});
test('一键清理所有受管缓存，历史会话、记忆、配置、原图和音乐逐字节不变',async()=>{
 const dir=fresh('protected'),manager=new StorageManager(dir);for(const sub of ['db','user','music','photos'])fs.mkdirSync(path.join(dir,sub));
 const store=new StateStore(path.join(dir,'db','state.json'));store.rememberTaste('记忆不能删除');for(let i=0;i<205;i++)store.addMessage({role:'user',text:'会话-'+i});
 const keep=['db/state.json','db/state.json.memory/history.jsonl','user/taste.md','.env','album.json','photos/original.png','music/song.mp3'];
 for(const f of keep.slice(2))fs.writeFileSync(path.join(dir,f),'keep '+f);const hashes=keep.map(f=>sha(path.join(dir,f)));
 manager.tts.put(name(1),Buffer.from('ID3cached'));manager.photos.put('a'.repeat(64)+'.jpg',Buffer.from('thumbnail'));manager.voice.put('b'.repeat(32)+'.wav',Buffer.from('recording'));for(const key of ['tts','photos','voice'])manager[key].pins.clear();
 const unknown=path.join(dir,'cache/tts/do-not-delete.txt');fs.writeFileSync(unknown,'keep');
 const result=await manager.clear();assert.equal(result.removed,3);assert.deepEqual(keep.map(f=>sha(path.join(dir,f))),hashes);assert.ok(fs.existsSync(unknown));
 const reloaded=new StateStore(path.join(dir,'db','state.json'));assert.equal(reloaded.archive.page({type:'message'}).total,205);assert.equal(reloaded.getAgentMemory().tasteNotes[0].text,'记忆不能删除');
 assert.equal((await manager.clear()).removed,0);assert.equal(manager.preview,undefined);
});
test('一键清理内部复核文件身份，扫描后发生变更或开始播放的文件都跳过',async()=>{
 const manager=new StorageManager(fresh('stale'));manager.tts.put(name(1),Buffer.from('ID3one'));manager.tts.put(name(2),Buffer.from('ID3two'));manager.tts.pins.clear();
 const remove=manager.tts.remove.bind(manager.tts);let first=true;manager.tts.remove=file=>{if(first){first=false;manager.tts.pin(name(1));fs.appendFileSync(manager.tts.file(name(2)),'changed')}return remove(file)};
 const result=await manager.clear();assert.equal(result.removed,0);assert.equal(result.skipped,2);assert.deepEqual(result.errors,[]);
});
test('一键清理合并入口但保留并发保护，浏览器清理完成前拒绝重复请求',async()=>{
 const manager=new StorageManager(fresh('concurrent'));let finish;let calls=0;const pending=manager.clear({clearBrowserCache:()=>{calls++;return new Promise(resolve=>finish=resolve)}});
 await assert.rejects(manager.clear(),error=>error.status===409);assert.equal(calls,1);finish();assert.equal((await pending).browser,true);assert.equal(manager.clearing,false);assert.equal((await manager.clear()).removed,0);
});
test('清理失败如实返回并释放锁，不触碰其他目录或继续清理浏览器',async()=>{
 const manager=new StorageManager(fresh('failed'));manager.tts.put(name(1),Buffer.from('one'));manager.tts.put(name(2),Buffer.from('two'));manager.tts.pins.clear();let calls=0;
 manager.tts.remove=()=>{throw new Error('fixture access denied')};const result=await manager.clear({clearBrowserCache:()=>calls++});assert.equal(result.errors.length,1);assert.equal(result.removed,0);assert.equal(manager.tts.list().length,2);assert.equal(calls,0);assert.equal(manager.clearing,false);
 const browser=await new StorageManager(fresh('browser-failed')).clear({clearBrowserCache:()=>{throw new Error('fixture browser failure')}});assert.equal(browser.browser,false);assert.match(browser.errors[0],/浏览器缓存清理失败/);
});
test('清理时已消失的缓存跳过，仍继续清理其他安全文件',async()=>{
 const manager=new StorageManager(fresh('missing'));manager.tts.put(name(1),Buffer.from('one'));manager.tts.put(name(2),Buffer.from('two'));manager.tts.pins.clear();const remove=manager.tts.remove.bind(manager.tts);let first=true;
 manager.tts.remove=file=>{if(first){first=false;throw Object.assign(new Error('missing fixture'),{code:'ENOENT'})}return remove(file)};
 const result=await manager.clear();assert.equal(result.removed,1);assert.equal(result.skipped,1);assert.deepEqual(result.errors,[]);
});
test('容量和过期淘汰有效，自动清理关闭时不会淘汰',()=>{
 const manager=new StorageManager(fresh('prune'));manager.tts.auto=false;manager.tts.put(name(1),Buffer.alloc(32));manager.tts.put(name(2),Buffer.alloc(32));manager.tts.pins.clear();const old=new Date(Date.now()-20*86400000);fs.utimesSync(manager.tts.file(name(1)),old,old);manager.tts.maxBytes=40;assert.equal(manager.tts.prune().removed,1);assert.ok(fs.existsSync(manager.tts.file(name(2))));
 manager.savePolicy({auto:false});manager.tts.put(name(3),Buffer.alloc(100));assert.ok(fs.existsSync(manager.tts.file(name(2))));assert.ok(fs.existsSync(manager.tts.file(name(3))));
});
test('拒绝清理外部路径、共享硬链接、目录联接与路径穿越',async()=>{
 const dir=fresh('bounds'),external=fresh('external'),manager=new StorageManager(dir,external);fs.writeFileSync(path.join(external,name(1)),'keep');await assert.rejects(manager.clear());assert.throws(()=>manager.tts.file('../.env'));
 const normal=new StorageManager(dir);fs.mkdirSync(normal.tts.root,{recursive:true});fs.linkSync(path.join(external,name(1)),path.join(normal.tts.root,name(2)));assert.equal((await normal.clear()).removed,0);
 const junctionRoot=fresh('junction-case');fs.mkdirSync(path.join(junctionRoot,'cache'));fs.symlinkSync(external,path.join(junctionRoot,'cache','tts'),'junction');const linked=new StorageManager(junctionRoot);await assert.rejects(linked.clear());assert.equal(fs.readFileSync(path.join(external,name(1)),'utf8'),'keep');
});
test('相册只引用原图、去重，缩略图清理后可重建且不会删除原图',async()=>{
 const dir=fresh('album'),manager=new StorageManager(dir),album=new AlbumStore(dir,manager.photos),photo=path.join(dir,'source.png');fs.writeFileSync(photo,'original');const original=sha(photo);const first=album.add([photo,photo]);assert.equal(first.added,1);assert.equal(first.skipped,1);const id=first.items[0].id;
 let calls=0;const decode=async()=>{calls++;return Buffer.from('jpeg')};assert.equal((await album.image(id,decode)).toString(),'jpeg');await album.image(id,decode);assert.equal(calls,1);
 manager.photos.pins.clear();await manager.clear();await album.image(id,decode);assert.equal(calls,2);assert.equal(sha(photo),original);album.update({removeId:id});assert.ok(fs.existsSync(photo));assert.equal(album.public().items.length,0);
});
test('相册支持顺序、随机、暂停与重启保存；丢失原图明确标记',()=>{
 const dir=fresh('album-options'),manager=new StorageManager(dir),album=new AlbumStore(dir,manager.photos);for(const f of ['a.png','b.jpg'])fs.writeFileSync(path.join(dir,f),'image');album.add(['a.png','b.jpg'].map(f=>path.join(dir,f)));const ids=album.public().items.map(i=>i.id);album.update({order:[...ids].reverse(),options:{mode:'shuffle',paused:true,intervalSec:8}});const read=new AlbumStore(dir,manager.photos);assert.equal(read.public().options.paused,true);assert.equal(read.public().items[0].id,ids[1]);assert.throws(()=>read.update({options:{intervalSec:1}}));fs.renameSync(path.join(dir,'a.png'),path.join(dir,'moved.png'));assert.equal(read.public().items[1].available,false);
});

test('相册参数验证失败不污染已保存状态',()=>{
 const dir=fresh('album-atomic'),manager=new StorageManager(dir),album=new AlbumStore(dir,manager.photos);const before=structuredClone(album.public());assert.throws(()=>album.update({options:{mode:'shuffle'},order:['invalid']}));assert.deepEqual(album.public(),before);
});
test('历史归档能跨越分块边界读取中文，不因破损行丢弃后续记录',()=>{
 const store=new StateStore(path.join(fresh('unicode'),'state.json'));const text='中文记忆'.repeat(18000);store.addMessage({role:'user',text});fs.appendFileSync(store.archive.file,'\n{broken');store.addMessage({role:'user',text:'后续完整记录'});const page=store.archive.page({type:'message'});assert.equal(page.total,2);assert.equal(page.items[1].value.text,text);
});
test('损坏的主记忆文件停止加载，不覆盖用户原件',()=>{
 const file=path.join(fresh('damaged'),'state.json');fs.writeFileSync(file,'{damaged');assert.throws(()=>new StateStore(file),/保护原文件/);assert.equal(fs.readFileSync(file,'utf8'),'{damaged');
});
test('相册循环尊重音乐暂停、系统减少动态效果与手动暂停',async t=>{
 const {AlbumPlayer}=await import('../pwa/album-player.js');const oldMatch=globalThis.matchMedia;globalThis.matchMedia=()=>({matches:false});t.after(()=>{if(oldMatch)globalThis.matchMedia=oldMatch;else delete globalThis.matchMedia});
 const oldDocument=globalThis.document;globalThis.document={hidden:false};t.after(()=>{globalThis.document=oldDocument});
 const player=Object.create(AlbumPlayer.prototype);Object.assign(player,{state:{options:{enabled:true,cycle:true,paused:false,mode:'ordered',intervalSec:5}},items:[{id:'one'},{id:'two'}],audio:{paused:true},elapsed:4,index:0,busy:false,show:async()=>{}});
 await player.tick();assert.equal(player.index,0);player.audio.paused=false;await player.tick();assert.equal(player.index,1);player.elapsed=4;player.state.options.paused=true;await player.tick();assert.equal(player.index,1);player.state.options.paused=false;globalThis.document.hidden=true;await player.tick();assert.equal(player.index,1);
 globalThis.document.hidden=false;t.mock.method(globalThis,'matchMedia',()=>({matches:true}));await player.tick();assert.equal(player.index,1);
});

test('解码前检查图片尺寸，拒绝伪造超大 PNG 和不支持格式',async()=>{
 const {photoDimensions}=await import('../server/albums.js');const png=Buffer.alloc(24);Buffer.from([137,80,78,71,13,10,26,10]).copy(png);png.writeUInt32BE(100,16);png.writeUInt32BE(50,20);assert.deepEqual(photoDimensions(png),{width:100,height:50});png.writeUInt32BE(999999,16);assert.throws(()=>photoDimensions(png));assert.throws(()=>photoDimensions(Buffer.from('not a photo')));
});
