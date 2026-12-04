import {mockIntentFetch} from './helpers/intent-fixture.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'claudio-discovery-test-'));
Object.assign(process.env,{CLAUDIO_DATA_DIR:dir,CLAUDIO_ENV_PATH:path.join(dir,'.env'),STATE_DB_PATH:path.join(dir,'state.json')});
const {config}=await import('../server/config.js');
const {ncmClient,createNcmClient}=await import('../server/ncm-service.js');
const {state,StateStore}=await import('../server/state.js');
const {handleChatIntent,prepareNextTrack}=await import('../server/router.js');
const {searchTracks}=await import('../server/adapters/ncm.js');
const old={id:'ncm:101',title:'旧歌',artist:'旧歌手',url:'/api/music/stream/ncm/101',source:'ncm'};
const song=(id,name)=>({id,name,ar:[{name:'歌手'+id}],dt:180000});
test.beforeEach(t=>{
 state.data=new StateStore(path.join(dir,'fresh')).data;state.setNowPlaying(old);state.setQueue([]);
 Object.assign(config.music,{provider:'netease'});config.ncm.cookie='MUSIC_U=fixture';config.fish.apiKey='';config.weather.apiKey='';config.feishu.appId='';
 Object.assign(config.deepseek,{channel:'custom',apiBase:'http://ai.fixture/v1',apiKey:'fixture',model:'fixture'});
 mockIntentFetch(t,async url=>String(url).includes('chat/completions')?Response.json({choices:[{message:{content:JSON.stringify({intent:'mood_curate',say:'听首旧歌。',actions:[{type:'play_now'}],play:[{id:old.id,title:old.title,artist:old.artist}]})}}]}):new Response('ID3fixture',{headers:{'content-type':'audio/mpeg'}}));
});
test('HTTP 200 的登录失效业务码不能伪装成空曲库',async()=>{
 const client=createNcmClient({bootstrap:async()=>{},runtimeDir:dir,load:name=>name.endsWith('/request.js')?()=>{}:async()=>({status:200,body:{code:301,message:'fixture private upstream'}})});
 await assert.rejects(client.request('cloudsearch',{keywords:'新歌'}),/登录.*失效/);
});
test('cloudsearch 空结果会继续尝试搜索接口而不是直接放弃',async t=>{
 const calls=[];t.mock.method(ncmClient,'request',async(name)=>{calls.push(name);if(name==='cloudsearch')return {code:200,result:{songs:[]}};if(name==='search')return {code:200,result:{songs:[song(102,'新歌')]}};if(name==='song_url_v1')return {data:[{url:'https://m1.music.126.net/a.mp3',code:200}]};return {}});
 assert.equal((await searchTracks('新歌',1))[0]?.id,'ncm:102');assert.ok(calls.includes('search'));
});
test('连续推荐不能被模型固定选中的已播旧歌锁死',async t=>{
 let searches=0;t.mock.method(ncmClient,'request',async(name)=>{if(['cloudsearch','search'].includes(name)){searches++;return {code:200,result:{songs:[song(101,'旧歌'),...Array.from({length:14},(_,i)=>song(102+i,'新歌'+i))]}}}if(name==='song_url_v1')return {data:[{url:'https://m1.music.126.net/a.mp3',code:200}]};return {}});
 const first=await handleChatIntent('推荐点没听过的音乐并播放');
 assert.notEqual(first.nowPlaying.id,old.id,'不能重复当前曲目');
 const second=await handleChatIntent('再推荐点新歌播放');
 assert.notEqual(second.nowPlaying.id,first.nowPlaying.id,'连续推荐需要排除近期已播');assert.notEqual(second.nowPlaying.id,old.id);assert.ok(searches>0);
});
test('自动续播排除已播曲目，不重新排入同一首',async t=>{
 t.mock.method(ncmClient,'request',async name=>['cloudsearch','search'].includes(name)?{result:{songs:[song(101,'旧歌'),song(105,'下一首新歌')]}}:name==='song_url_v1'?{data:[{url:'https://m1.music.126.net/a.mp3',code:200}]}:{});
 const next=await prepareNextTrack();assert.ok(next);assert.notEqual(next.id,old.id);assert.equal(new Set(state.getQueue().map(t=>t.id)).size,state.getQueue().length);
});

test('精确点歌允许用户主动重播，不受推荐去重规则影响',async t=>{
 t.mock.method(ncmClient,'request',async name=>['cloudsearch','search'].includes(name)?{result:{songs:[song(101,'旧歌')]}}:name==='song_url_v1'?{data:[{url:'https://m1.music.126.net/a.mp3',code:200}]}:{});
 const reply=await handleChatIntent('播放旧歌');assert.equal(reply.nowPlaying.id,old.id);assert.equal(reply.musicSearch.found,true);
});
test('接口断网必须告知连接失败，不能说成曲库没有歌曲',async t=>{
 const {NcmError}=await import('../server/ncm-service.js');
 t.mock.method(ncmClient,'request',async()=>{throw new NcmError('网易云服务连接失败，请检查网络后重试（不是未找到歌曲）','unavailable')});
 const reply=await handleChatIntent('播放新歌');assert.match(reply.message.text,/连接失败/);assert.doesNotMatch(reply.message.text,/未找到这次/);assert.equal(reply.nowPlaying.id,old.id);
});
test('账号完整音轨权限不足有独立提示，不能退为试听',async t=>{
 t.mock.method(ncmClient,'request',async name=>['cloudsearch','search'].includes(name)?{result:{songs:[song(102,'受限曲目')]}}:name==='song_url_v1'?{data:[{url:'https://m1.music.126.net/trial.mp3',code:200,freeTrialInfo:{start:0,end:30}}]}:{});
 const reply=await handleChatIntent('播放受限曲目');assert.match(reply.message.text,/完整播放权限/);assert.equal(reply.nowPlaying.id,old.id);
});
test('保存的 Cookie 不等于有效账号：真实验证、缓存与凭据切换',async t=>{
 const {getNeteaseLoginStatus}=await import('../server/adapters/netease.js');let calls=0;
 t.mock.method(ncmClient,'request',async name=>{assert.equal(name,'login_status');calls++;return {data:{code:200,account:{id:9},profile:null}}});
 config.ncm.cookie='expired-fixture';assert.equal((await getNeteaseLoginStatus({refresh:true})).status,'expired');
 await getNeteaseLoginStatus();assert.equal(calls,1);
 config.ncm.cookie='new-fixture';t.mock.method(ncmClient,'request',async()=>({data:{code:200,account:{id:9},profile:{userId:9}}}));
 assert.equal((await getNeteaseLoginStatus()).loggedIn,true);
 config.ncm.cookie='';assert.equal((await getNeteaseLoginStatus()).status,'guest');
});
test('登录验证暂时断网不删除凭据，不冒充已登录或已过期',async t=>{
 const {getNeteaseLoginStatus}=await import('../server/adapters/netease.js');const {NcmError}=await import('../server/ncm-service.js');
 config.ncm.cookie='network-fixture';t.mock.method(ncmClient,'request',async()=>{throw new NcmError('网络暂不可用')});
 assert.equal((await getNeteaseLoginStatus({refresh:true})).status,'unavailable');assert.equal(config.ncm.cookie,'network-fixture');
});
test('推荐按历史的 trackId 去重，而不是误用每次播放的记录 UUID',async()=>{
 const {excludePlayed}=await import('../server/music-discovery.js');
 assert.deepEqual(excludePlayed([{...old,artist:'另一个元数据写法'}],[{id:'history-uuid',trackId:old.id,title:old.title,artist:old.artist}]),[]);
});

test('第一页面全是旧歌时请求下一页，绝不循环取第一页',async t=>{
 const offsets=[];const rows=Array.from({length:40},(_,i)=>song(200+i,'听过'+i));
 t.mock.method(ncmClient,'request',async(name,params)=>{if(['cloudsearch','search'].includes(name)){offsets.push(params.offset);return {result:{songs:params.offset? [song(999,'下一页新歌')]:rows}}}return {data:[{url:'https://m1.music.126.net/page.mp3',code:200}]}});
 const tracks=await searchTracks('轻音乐',1,null,{excludeTracks:rows.map(s=>({trackId:'ncm:'+s.id,id:'history-'+s.id,title:s.name,artist:'歌手'}))});
 assert.equal(tracks[0].id,'ncm:999');assert.deepEqual(offsets,[0,40]);
});
test('连续十二轮推荐都来自新候选，不依赖模型遵守去重提示',async t=>{
 const rows=Array.from({length:40},(_,i)=>song(400+i,'候选'+i));
 t.mock.method(ncmClient,'request',async name=>['cloudsearch','search'].includes(name)?{result:{songs:rows}}:name==='song_url_v1'?{data:[{url:'https://m1.music.126.net/new.mp3',code:200}]}:{});
 const ids=new Set();for(let i=0;i<12;i++){const result=await handleChatIntent('推荐点新歌并播放');assert.ok(result.nowPlaying);assert.ok(!ids.has(result.nowPlaying.id));ids.add(result.nowPlaying.id)}assert.equal(ids.size,12);
});

test('口语推荐能落到新歌检索，否定推荐不能误触发',async()=>{
 const {parseCurationRequest}=await import('../server/music-intent.js');
 for(const text of ['推荐几首吧','搜点好听的歌','推荐点新音乐'])assert.ok(parseCurationRequest(text),text);
 for(const text of ['不要推荐音乐','不用搜歌','别推荐歌给我'])assert.equal(parseCurationRequest(text),null,text);
});
