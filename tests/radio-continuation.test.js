import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'claudio-continuation-'));process.env.CLAUDIO_DATA_DIR=dir;process.env.CLAUDIO_ENV_PATH=path.join(dir,'.env');process.env.STATE_DB_PATH=path.join(dir,'state.json');
const {StateStore}=await import('../server/state.js');
const {filterAndDiversifyTracks,diversityState}=await import('../server/music-diversity.js');
const {createRadioContinuation,pruneRadioQueue}=await import('../server/radio-continuation.js');
const {styleSwitchIntent}=await import('../server/intent.js');
const track=(id,artist='艺人'+id)=>({id:'ncm:'+id,title:'作品'+id,artist,source:'ncm',url:'/api/music/stream/ncm/'+id});
const store=()=>new StateStore(path.join(dir,Math.random()+'.json'));
test('播放历史只保留50首并持久化恢复，旧plays自动迁移',()=>{
 const s=store();for(let i=1;i<=55;i++)s.setNowPlaying(track(i));assert.equal(s.getPlayHistory().length,50);assert.equal(s.getPlayHistory()[0].id,'ncm:6');
 const loaded=new StateStore(s.filePath);assert.deepEqual(loaded.getPlayHistory(),s.getPlayHistory());
 const raw=JSON.parse(fs.readFileSync(s.filePath));delete raw.playHistory;fs.writeFileSync(s.filePath,JSON.stringify(raw));assert.equal(new StateStore(s.filePath).getPlayHistory().length,50);
});
test('按id或标准化曲名歌手去重，最近6首和当天3次歌手冷却，批次内不重复歌手',()=>{
 const s=store();s.setNowPlaying(track(1,'艺人A'));s.setNowPlaying(track(2,'艺人A'));s.setNowPlaying(track(3,'艺人A'));for(let i=10;i<18;i++)s.setNowPlaying(track(i));
 const candidates=[track(1,'换名'),{...track(99,'艺人10'),title:' 作品10 '},track(110,'艺人A'),track(111,'艺人17'),track(112,'新艺人'),track(113,'新艺人'),track(114,'新艺人2')];
 assert.deepEqual(filterAndDiversifyTracks(candidates,s).map(t=>t.id),['ncm:112','ncm:114']);assert.ok(diversityState(s).cooldownArtists.includes('艺人A'));
 assert.equal(filterAndDiversifyTracks([track(110,'艺人A')],s,{explicitArtist:'艺人A'}).length,1);
});
test('当天三次计数不会因50首历史轮转丢失；临时冷却到期失效',()=>{
 const s=store();for(let i=1;i<=3;i++)s.setNowPlaying(track(i,'高频歌手'));for(let i=10;i<70;i++)s.setNowPlaying(track(i));assert.ok(!s.getPlayHistory().some(t=>t.artist==='高频歌手'));assert.ok(diversityState(s).cooldownArtists.includes('高频歌手'));
 s.cooldownCurrentMusic({now:100,durationMs:100});assert.equal(s.data.musicCooldowns[0].expiresAt,200);
});
test('连续5批每批6首不重复且不同歌手；既有队列不会回滚到第0首',async()=>{
 const s=store(),events=[],catalog=Array.from({length:100},(_,i)=>track(i+100));s.setNowPlaying(track(1,'旧歌手'));
 const next=createRadioContinuation({store:s,broadcast:(type,payload)=>events.push({type,payload}),run:async(name,args,ctx)=>{assert.equal(name,'search_playlist');return {ok:true,data:{tracks:catalog.filter(t=>!ctx.musicOptions.excludeTracks.some(p=>(p.trackId||p.id)===t.id)).slice(0,10)}}}});
 const played=[];for(let batch=0;batch<5;batch++){const added=await next();assert.equal(added.length,6);while(s.getQueue().length)played.push(s.shiftNextTrack());}
 assert.equal(played.length,30);assert.equal(new Set(played.map(t=>t.id)).size,30);assert.equal(new Set(played.map(t=>t.artist)).size,30);assert.equal(s.getQueue().length,0);assert.equal(events.filter(e=>e.type==='queue_updated').length,5);
});
test('重复续播合并，用户切歌后迟到结果不能回填；无可播音乐保持空队列',async()=>{
 const s=store();let release;const gate=new Promise(r=>release=r);let calls=0;let revision=0;
 const next=createRadioContinuation({store:s,capture:()=>{const old=revision;return ()=>old===revision},run:async()=>{calls++;await gate;return {ok:true,data:{tracks:[track(20),track(21)]}}}});
 const a=next(),b=next();revision++;release();await Promise.all([a,b]);assert.equal(calls,1);assert.equal(s.getQueue().length,0);
 const empty=createRadioContinuation({store:s,run:async()=>({ok:false,error:{code:'search_timeout'}})});await empty();assert.equal(s.getQueue().length,0);
});
test('旧自动队列中的已播/同歌手项剔除，明确点名曲目不受自动冷却影响',()=>{
 const s=store();s.setNowPlaying(track(1,'A'));s.setQueue([track(2,'A'),track(3,'B'),track(4,'B'),{...track(5,'A'),radioAuto:false}]);
 assert.deepEqual(pruneRadioQueue(s).map(t=>t.id),['ncm:3','ncm:5']);
});
test('换风格口语覆盖，无播放意图的音乐聊天或明确拒绝换歌不误切',()=>{
 for(const text of ['换个风格','换点别的','换一种','听腻了','别放这种了','来点适合深夜的爵士','来点轻快的','来点节奏感强的'])assert.equal(styleSwitchIntent(text)?.intent,'SWITCH_STYLE',text);
 for(const text of ['我不喜欢说唱','别换歌，聊聊爵士','换风格是什么意思','今天很累'])assert.equal(styleSwitchIntent(text),null,text);
});

test('日内冷却按用户时区跨日计算；风格临时冷却到期解除',()=>{
 const now=Date.parse('2026-11-29T01:00:00Z');const history=Array.from({length:3},(_,i)=>({...track(i+1,'当日歌手'),playedAt:'2026-11-28T12:00:00Z'}));
 for(let i=10;i<17;i++)history.push({...track(i),playedAt:'2026-11-29T00:59:00Z'});
 const data={playHistory:history,musicCooldowns:[{artists:['临时歌手'],styles:['摇滚'],expiresAt:now+10}]};
 assert.ok(diversityState(data,{now,timezone:'America/Los_Angeles'}).cooldownArtists.includes('当日歌手'));
 assert.ok(!diversityState(data,{now,timezone:'Asia/Shanghai'}).cooldownArtists.includes('当日歌手'));
 assert.ok(diversityState(data,{now}).cooldownArtists.includes('临时歌手'));
 assert.ok(!diversityState(data,{now:now+11}).cooldownArtists.includes('临时歌手'));
});
test('不误判带换风格词的歌名，指定风格失败不偷偷换别的风格',async()=>{
 const {fallbackQueries}=await import('../server/music-fallback.js');const s=store();
 assert.equal(styleSwitchIntent('播放《换一种风格》'),null);assert.equal(styleSwitchIntent('不要来点爵士'),null);
 assert.ok(fallbackQueries('来点适合深夜的爵士',s).every(q=>q.includes('爵士')));
 s.setNowPlaying({...track(1),style:'爵士'});s.cooldownCurrentMusic({requestedStyle:'爵士'});
 assert.ok(fallbackQueries('来点适合深夜的爵士',s,{switchStyle:true}).length>0);
});
