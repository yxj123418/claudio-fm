import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'claudio-music-flow-'));
Object.assign(process.env,{CLAUDIO_DATA_DIR:dir,CLAUDIO_ENV_PATH:path.join(dir,'.env'),STATE_DB_PATH:path.join(dir,'state.json')});
const {StateStore}=await import('../server/state.js');
const {config}=await import('../server/config.js');
const {createIntentRouter}=await import('../server/intent-router.js');
const {filterAndDiversifyTracks}=await import('../server/music-diversity.js');
const {styleSwitchIntent,explicitListening}=await import('../server/intent.js');
const {fallbackQueries}=await import('../server/music-fallback.js');
Object.assign(config.deepseek,{channel:'custom',apiKey:'fixture'});
const input='我人格变了 我想听激情一点的';
const track=(id,artist='歌手'+id,style='摇滚')=>({id:'ncm:'+id,title:'曲目'+id,artist,style,source:'ncm',url:'/api/music/stream/ncm/'+id});
function rig({candidates=[track(201),track(202)],searchResult,classification='CHAT',llmError=false,contextError=false}={}){
 const store=new StateStore(path.join(dir,Math.random()+'.json')),events=[],calls=[];
 const hub=createIntentRouter({store,broadcast:(type,payload)=>events.push({type,payload}),reply:()=>{let result={};return{update(){},finish(text){result={message:{text}};events.push({type:'chat_message',payload:{text}})},get result(){return result}}},context:async()=>{if(contextError)throw new Error('fixture context failure');return ({systemPrompt:'',userPrompt:'',fragments:{corpus:{playlists:{collections:[]}},environment:{},availableTracks:[]}})},llm:async()=>{if(llmError)throw new Error('fixture model failure');return ({say:'想听激情一点的，这就换。稍等一下，我去找几首带劲的。',play:[],actions:[]})},resolve:async()=>[],discover:async()=>{calls.push({name:'discover'});return []},activate:async t=>store.setNowPlaying(t),control:async()=>({}),classify:async()=>({intent:classification,confidence:.99,entities:{artists:[],tracks:[],playlist_keywords:[],mood:'',scene:'',sentiment:'neutral'},explicit_play:false}),toolRunner:async(name,args,ctx)=>{calls.push({name,args});if(name==='search_playlist')return searchResult?searchResult(name,args):{ok:true,data:{tracks:candidates}};if(name==='search_music')return searchResult?searchResult(name,args):{ok:true,data:candidates};if(name==='control_player'){store.setQueue(args.tracks.slice(1));store.setNowPlaying(args.tracks[0]);return {ok:true,data:{}}}return {ok:true,data:[]}}});
 return {store,events,calls,send:async text=>hub.handle(text,{message:store.addMessage({role:'user',text})})};
}
test('线上原话：人格变了想听激情一点的，空play也必须真实检索并切播',async()=>{
 const r=rig();r.store.setNowPlaying(track(1,'旧歌手','民谣'));r.store.setQueue([track(2,'旧歌手','民谣')]);
 const result=await r.send(input);
 console.log('REPRO_FLOW '+JSON.stringify({intent:result.intent,toolCalls:r.calls.map(c=>c.name),nowPlaying:r.store.getNowPlaying().id,events:r.events.map(e=>e.type)}));
 assert.equal(result.intent,'SWITCH_STYLE');assert.ok(r.calls.some(c=>['search_playlist','search_music'].includes(c.name)));assert.notEqual(r.store.getNowPlaying().id,'ncm:1');assert.ok(r.store.getQueue().length>0);
});

test('复合句、激情带劲燃等口语统一换风格；否定、歌名和闲聊不误触发',()=>{
 for(const text of [input,'我人格变了，我想听激情一点的','今天忙坏了但是想听带劲一点的','来点带劲的','换点燃的','我想听轻快一点的','放点摇滚','我想听空灵一点的']){
  assert.equal(styleSwitchIntent(text)?.intent,'SWITCH_STYLE',text);assert.equal(explicitListening(text),true,text);
 }
 for(const text of ['我喜欢激情一点的','我想听你说激情音乐的故事','不想听激情一点的','不要来点爵士','播放《激情一点的》','换风格是什么意思','别换歌，聊聊摇滚'])assert.equal(styleSwitchIntent(text),null,text);
 const r=rig();assert.ok(fallbackQueries(input,r.store).some(q=>q.includes('摇滚 燃')));assert.ok(fallbackQueries(input,r.store).some(q=>q.includes('节奏 电子')));
});
test('歌单成功但为空也必须退到单曲，再换高命中率情绪词，不停在第一次空结果',async()=>{
 const r=rig({searchResult:(name,args)=>{
  const keyword=args.keyword||args.query;
  return keyword.includes('节奏 电子')?{ok:true,data:name==='search_playlist'?{tracks:[track(301),track(302)]}:[track(301)]}:{ok:true,data:name==='search_playlist'?{tracks:[]}:[]};
 }});
 r.store.setNowPlaying(track(1,'旧歌手','民谣'));const result=await r.send(input);
 assert.equal(result.musicSearch.found,true);assert.equal(r.store.getNowPlaying().id,'ncm:301');
 assert.ok(r.calls.some(c=>c.name==='search_music'&&c.args.query.includes('摇滚 燃')));assert.ok(r.calls.some(c=>c.name==='search_playlist'&&c.args.keyword.includes('节奏 电子')));
});
test('严格结果全被歌手冷却时逐级放宽，但不放开已播录音、雷区或当前歌手',()=>{
 const r=rig(),s=r.store;s.setNowPlaying(track(1,'歌手A'));s.setNowPlaying(track(2,'歌手B'));s.setNowPlaying(track(3,'当前歌手'));
 const candidates=[track(1,'歌手A'),track(11,'歌手A'),track(12,'歌手B'),track(13,'当前歌手'),track(14,'雷区歌手')];
 const options={constraints:{exclude_artists:['雷区歌手']},limit:6};
 assert.equal(filterAndDiversifyTracks(candidates,s,{...options,allowCooldownFallback:false}).length,0);
 const relaxed=filterAndDiversifyTracks(candidates,s,options);assert.deepEqual(relaxed.map(t=>t.id),['ncm:11','ncm:12']);assert.ok(relaxed.every(t=>t.cooldownRelaxation===2));
 assert.equal(filterAndDiversifyTracks([track(1,'歌手A'),track(13,'当前歌手'),track(14,'雷区歌手')],s,options).length,0);
});
test('非当前高频歌手先放宽日冷却，严格已有新歌时不放宽',()=>{
 const r=rig(),s=r.store;for(let i=1;i<=3;i++)s.setNowPlaying(track(i,'高频歌手'));for(let i=10;i<18;i++)s.setNowPlaying(track(i));
 const relaxed=filterAndDiversifyTracks([track(101,'高频歌手')],s);assert.equal(relaxed.length,1);assert.equal(relaxed[0].cooldownRelaxation,1);
 const strict=filterAndDiversifyTracks([track(101,'高频歌手'),track(102,'新人')],s);assert.deepEqual(strict.map(t=>t.id),['ncm:102']);assert.equal(strict[0].cooldownRelaxation,undefined);
});
test('接口全部失败时不能静默：有最终错误对话和service_error，旧曲保持不变',async()=>{
 const r=rig({searchResult:()=>{throw Object.assign(new Error('fixture unavailable'),{code:'unavailable'})}});r.store.setNowPlaying(track(1));
 const result=await r.send(input);assert.equal(result.musicSearch.found,false);assert.equal(r.store.getNowPlaying().id,'ncm:1');assert.ok(r.calls.filter(c=>['search_playlist','search_music'].includes(c.name)).length>=4);
 assert.match(result.message.text,/连接失败|暂时不可用/);assert.ok(r.events.some(e=>e.type==='service_error'));assert.ok(r.events.filter(e=>e.type==='chat_message').length>=2);
});

test('模型抛错也不丢弃独立音乐通道；上下文异常向前端明确闭环',async()=>{
 const r=rig({llmError:true});r.store.setNowPlaying(track(1));const result=await r.send(input);assert.equal(result.musicSearch.found,true);assert.notEqual(r.store.getNowPlaying().id,'ncm:1');
 const broken=rig({contextError:true});broken.store.setNowPlaying(track(1));const failed=await broken.send(input);assert.equal(failed.musicSearch.found,false);assert.ok(broken.events.some(e=>e.type==='service_error'));assert.match(failed.message.text,/换歌未完成/);
});
