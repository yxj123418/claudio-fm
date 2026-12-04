import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'claudio-radio-diversity-'));
process.env.CLAUDIO_DATA_DIR=dir;process.env.CLAUDIO_ENV_PATH=path.join(dir,'.env');process.env.STATE_DB_PATH=path.join(dir,'state.json');
const {StateStore}=await import('../server/state.js');
const {config}=await import('../server/config.js');
const {createIntentRouter}=await import('../server/intent-router.js');
const {parseCurationRequest}=await import('../server/music-intent.js');
const {offlineIntent}=await import('../server/intent.js');
Object.assign(config.deepseek,{channel:'custom',apiKey:'fixture'});
const track=(id,artist='艺人'+id,style='流行')=>({id:'ncm:'+id,title:'作品'+id,artist,style,source:'ncm',url:'/api/music/stream/ncm/'+id});
const classification=(intent='CHAT')=>({intent,confidence:.95,entities:{artists:[],tracks:[],playlist_keywords:[],mood:'',scene:'',sentiment:'neutral'},explicit_play:intent!=='CHAT'});
function rig({intent='CHAT',proposals=[],candidates=[track(201,'艺人201','电子'),track(202,'艺人202','电子')]}={}){
 const store=new StateStore(path.join(dir,Math.random()+'.json')),events=[],calls=[];
 const hub=createIntentRouter({store,broadcast:(type,payload)=>events.push({type,payload}),reply:()=>{let result={};return {update(){},finish(text){result={message:{text}}},get result(){return result}}},context:async()=>({systemPrompt:'',userPrompt:'',fragments:{corpus:{playlists:{collections:[]}},environment:{},availableTracks:[]}}),llm:async()=>({say:'好，换一种感觉。',play:proposals,actions:[]}),resolve:async()=>proposals,discover:async()=>{calls.push({name:'search_music',args:{}});return candidates},activate:async t=>store.setNowPlaying(t),control:async()=>({}),classify:async()=>classification(intent),toolRunner:async(name,args)=>{calls.push({name,args});if(name==='search_playlist')return {ok:true,data:{tracks:candidates}};if(name==='control_player'){store.setQueue(args.tracks.slice(1));store.setNowPlaying(args.tracks[0]);return {ok:true,data:{}}}return {ok:true,data:[]}}});
 return {store,hub,calls,events,send:async text=>hub.handle(text,{message:store.addMessage({role:'user',text})})};
}
test('明确换风格不能被 CHAT 分类吞掉，空 play 仍调用歌单工具并替换队列',async()=>{
 const r=rig();r.store.setNowPlaying(track(1,'旧艺人'));r.store.setQueue([track(2,'旧艺人')]);
 const result=await r.send('听腻了，换个别的风格');
 assert.equal(result.intent,'SWITCH_STYLE');assert.ok(r.calls.some(c=>c.name==='search_playlist'));
 assert.equal(r.store.getNowPlaying().id,'ncm:201');assert.ok(!r.store.getQueue().some(t=>t.id==='ncm:2'));
});
test('推荐入队硬过滤刚播放歌手与同歌手多曲，而非依赖模型自律',async()=>{
 const r=rig({intent:'RECOMMEND',proposals:[track(11,'旧艺人'),track(12,'新艺人'),track(13,'新艺人'),track(14,'另一艺人')]});r.store.setNowPlaying(track(1,'旧艺人'));
 await r.send('推荐一些适合放松的歌');const all=[r.store.getNowPlaying(),...r.store.getQueue()];
 assert.ok(all.every(t=>t.artist!=='旧艺人'));assert.equal(new Set(all.map(t=>t.artist)).size,all.length);
});

test('分类器误判明显推荐诉求为聊天时强制启动真实检索',async()=>{
 const r=rig();r.store.setNowPlaying(track(1,'旧艺人'));const result=await r.send('推荐几首没听过的音乐');
 assert.equal(result.intent,'RECOMMEND');assert.ok(r.calls.some(c=>['search_playlist','search_music'].includes(c.name)));assert.notEqual(r.store.getNowPlaying().id,'ncm:1');
});

test('泛推荐的新鲜度、场景和风格描述不能被识别成歌手名',()=>{
 for(const text of ['推荐几首没听过的音乐','推荐几首适合深夜的歌','推荐几首不同风格的歌','给我推荐几首写代码听的音乐']){
  assert.equal(parseCurationRequest(text)?.artist,undefined,text);
  assert.equal(offlineIntent(text).intent,'RECOMMEND',text);
 }
 assert.equal(parseCurationRequest('推荐几首陈奕迅的音乐').artist,'陈奕迅');
 assert.equal(offlineIntent('推荐几首陈奕迅的音乐').intent,'SEARCH');
});
