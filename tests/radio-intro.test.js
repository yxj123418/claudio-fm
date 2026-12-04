import {mockIntentFetch} from './helpers/intent-fixture.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'claudio-radio-intro-'));
process.env.CLAUDIO_DATA_DIR=dir;process.env.CLAUDIO_ENV_PATH=path.join(dir,'.env');process.env.STATE_DB_PATH=path.join(dir,'state.json');
const {handleChatIntent,prepareNextTrack,announceUpcomingTrackIntro,playNextInQueue}=await import('../server/router.js');
const {state,StateStore}=await import('../server/state.js');
const {config}=await import('../server/config.js');
const {ncmClient}=await import('../server/ncm-service.js');
const {streamHub}=await import('../server/ws.js');
let serial=880000,track,draft,script,requests,events,lyricCalls;
const summary='歌词把告别和重新出发放在了一起；可以留意它如何从不舍写到期待。';
test.beforeEach(t=>{
 state.data=new StateStore(path.join(dir,'initial')).data;
 state.setNowPlaying({id:'local:previous.wav',title:'上一首',artist:'上一位',source:'local',url:'/music/previous.wav'});
 track={id:'ncm:'+ ++serial,title:'远行 (Acoustic)',artist:'甲 / 乙',album:'旅途',source:'ncm',durationSec:180,url:'/api/music/stream/ncm/'+serial};
 draft='接下来是甲 / 乙的《远行 (Acoustic)》。';script=summary;requests=[];events=[];lyricCalls=0;
 Object.assign(config.deepseek,{channel:'custom',apiBase:'http://fixture.test/v1',apiKey:'fixture',model:'fixture'});
 config.fish.apiKey='';config.weather.apiKey='';config.feishu.appId='';config.music.provider='netease';config.ncm.cookie='';
 t.mock.method(streamHub,'broadcast',(type,payload)=>events.push({type,payload}));
 t.mock.method(ncmClient,'request',async name=>{
  if(name==='lyric_new'||name==='lyric'){lyricCalls++;return {lrc:{lyric:'[00:01]告别昨天的路口\n[00:04]带着期待重新出发\n[00:08]远行的风陪着我'}};}
  if(name==='cloudsearch'||name==='search')return {result:{songs:[{id:serial,name:track.title,ar:[{name:'甲'},{name:'乙'}],al:{name:track.album},dt:180000}]}};
  if(name==='song_url_v1')return {data:[{url:'https://m1.music.126.net/fixture.mp3',code:200}]};
  return {};
 });
 mockIntentFetch(t,async(url,init)=>{
  if(String(url).includes('chat/completions')){
   const req=JSON.parse(init.body);requests.push(req);
   const intro=req.messages[0].content.includes('曲目播报写作任务');
   return Response.json({choices:[{message:{content:JSON.stringify(intro?{intent:'chat_only',say:script,actions:[],play:[],reason:'radio_script'}:{intent:'mood_curate',say:draft,actions:[{type:'play_now'}],play:[track],reason:'test'})}}]});
  }
  return new Response('ID3fixture',{headers:{'content-type':'audio/mpeg'}});
 });
});
test('自动接歌在真实曲目验证后生成摘要，不再退化为只报歌名',async()=>{
 const next=await prepareNextTrack();assert.match(next.introSay,/告别和重新出发/);assert.ok(next.introSay.includes(track.title));assert.ok(next.introSay.includes(track.artist));
 assert.equal(requests.length,2);assert.ok(lyricCalls>0);assert.equal(state.getNowPlaying().title,'上一首');
 const prompt=requests.at(-1).messages.at(-1).content;assert.match(prompt,/告别昨天的路口/);assert.match(prompt,/旅途/);assert.doesNotMatch(prompt,/cookie|fixture\.mp3/);
});
test('好的摘要缺少完整联合署名时只补署名，不整段覆盖',async()=>{
 draft=summary+'听甲的远行。';script=draft;
 const next=await prepareNextTrack();assert.ok(next.introSay.includes(summary));assert.ok(next.introSay.includes(track.artist));
});
test('已有队列也会预备下一首摘要，尾奏只播报一次',async()=>{
 state.setQueue([track]);const next=await prepareNextTrack();assert.match(next.introSay,/告别和重新出发/);
 const first=announceUpcomingTrackIntro();assert.ok(first);assert.equal(announceUpcomingTrackIntro(),null);
 await playNextInQueue();assert.equal(state.getNowPlaying().id,track.id);assert.equal(events.filter(e=>e.type==='chat_message').length,1);
});
test('用户点歌即播并提供已核实的版本介绍，不等第二次摘要生成',async()=>{
 const result=await handleChatIntent('播放《远行 (Acoustic)》');assert.equal(result.nowPlaying.id,track.id);assert.match(result.nowPlaying.title,/Acoustic/);assert.match(result.message.text,/远行/);
 assert.ok(result.message.text.includes(track.artist));assert.equal(requests.length,1);
});
test('第二次模型仍只报名称时，用已验证的版本与专辑信息兜底',async()=>{
 script=draft;const next=await prepareNextTrack();assert.match(next.introSay,/不插电/);assert.match(next.introSay,/旅途/);assert.doesNotMatch(next.introSay,/钢琴|吉他|获奖|发行于/);
});
test('安静模式已有队列不查资料不生成语音；恢复播报后再补齐',async()=>{
 state.setQueue([track]);state.updatePrefs({quietRadio:true});await prepareNextTrack();assert.equal(requests.length,0);assert.equal(lyricCalls,0);assert.equal(announceUpcomingTrackIntro(),null);
 state.updatePrefs({quietRadio:false});await prepareNextTrack();assert.match(state.getQueue()[0].introSay,/告别和重新出发/);
});
test('异步摘要不能覆盖后来切换的歌曲与新队列',async t=>{
 state.setQueue([track]);let release,entered;
 const gate=new Promise(r=>release=r),ready=new Promise(r=>entered=r);
 mockIntentFetch(t,async()=>{entered();await gate;return Response.json({choices:[{message:{content:JSON.stringify({say:summary,actions:[],play:[]})}}]});});
 const pending=prepareNextTrack();const started=await Promise.race([ready.then(()=>true),new Promise(r=>setTimeout(()=>r(false),100))]);
 if(!started)assert.fail('已有队列没有进入摘要准备流程');
 state.setNowPlaying({...track,id:'new-selection',title:'新选择'});state.setQueue([{...track,id:'new-queue',title:'新队列'}]);release();await pending;
 assert.equal(state.getQueue()[0].id,'new-queue');assert.equal(state.getNowPlaying().title,'新选择');assert.equal(state.getQueue()[0].introSay,undefined);
});

const {sampleLyricEvidence,buildRadioBrief,ensureTrackCredit,hasRadioSummary}=await import('../server/radio-intro.js');
const {getTrackLyrics}=await import('../server/lyrics.js');
test('重复预取复用同一段介绍，改变用户人格后才重新准备',async()=>{
 state.setQueue([track]);await prepareNextTrack();const count=requests.length;await prepareNextTrack();assert.equal(requests.length,count);
 state.updatePrefs({userPersona:'称呼我小林，直说重点。'});await prepareNextTrack();assert.equal(requests.length,count+1);
 assert.match(requests.at(-1).messages[0].content,/称呼我小林/);
});
test('TTS、历史与尾奏事件使用同一份摘要，切歌不再重复朗读',async t=>{
 const texts=[];const originalFetch=globalThis.fetch;config.fish.apiKey='fixture';
 mockIntentFetch(t,async(url,init)=>{
  if(String(url).includes('/v1/tts'))texts.push(JSON.parse(init.body).text);
  return originalFetch(url,init);
 });
 state.setQueue([track]);const next=await prepareNextTrack();assert.ok(next.introAudioUrl);assert.deepEqual(texts,[next.introSay]);
 const message=announceUpcomingTrackIntro();assert.equal(message.text,next.introSay);assert.equal(events.find(e=>e.type==='dj_speech').payload.text,next.introSay);
 await playNextInQueue();assert.equal(events.filter(e=>e.type==='dj_speech').length,1);
});
test('缺少AI配置不会猜测执行自然语言点歌，明确提示且不改音乐',async()=>{
 config.deepseek.apiKey='';config.deepseek.channel='official';const result=await handleChatIntent('播放《远行 (Acoustic)》');
 assert.equal(result.nowPlaying.title,'上一首');assert.equal(requests.length,0);assert.equal(lyricCalls,0);assert.match(result.message.text,/配置 AI/);
});
test('歌词样本去时间轴和署名并限长，不凭普通歌名猜录音版本',async()=>{
 const evidence=sampleLyricEvidence({syncedLyrics:'[ar:某人]\n[00:00]作词：某人\n[00:01]第一句\n[00:02]第一句\n[00:03]第二句'});
 assert.equal(evidence,'第一句\n第二句');assert.ok(sampleLyricEvidence({plainLyrics:'字'.repeat(2000)}).length<=500);
 const brief=await buildRadioBrief({...track,title:'Live My Life'},{lyrics:false});assert.equal(brief.facts.version,'');
 assert.equal(hasRadioSummary(draft,track),false);assert.ok(ensureTrackCredit(summary,track).includes(summary));
});
test('歌词查询预算到期即取消请求，不污染正常歌词重试缓存',async t=>{
 const fresh={...track,id:'audius:budget-test',source:'audius'};let aborted=false;
 mockIntentFetch(t,async(_url,{signal})=>new Promise((resolve,reject)=>{
  signal.addEventListener('abort',()=>{aborted=true;reject(signal.reason)},{once:true});
 }));
 const started=Date.now();const value=await getTrackLyrics(fresh,{budgetMs:25});assert.ok(Date.now()-started<1000);assert.equal(value.status,'unavailable');assert.ok(aborted);
 mockIntentFetch(t,async()=>Response.json({trackName:fresh.title,artistName:fresh.artist,duration:180,plainLyrics:'恢复的歌词'}));
 assert.equal((await getTrackLyrics(fresh)).plainLyrics,'恢复的歌词');
});

test('点歌立即播放且不注入延迟切歌指令',async()=>{
 config.fish.apiKey='fixture';const result=await handleChatIntent('播放《远行 (Acoustic)》');
 assert.equal(result.speech,null);assert.equal(state.getNowPlaying().id,track.id);
 assert.ok(!events.some(e=>e.type==='dj_speech'&&e.payload.segue==='switch_after_tts'));
});

test('短预算摘要查询不会拖累同一首歌的正常歌词加载',async t=>{
 const fresh={...track,id:'audius:parallel-budget',source:'audius'};let count=0;
 mockIntentFetch(t,async(_url,{signal})=>{
  if(++count===1)return new Promise((resolve,reject)=>signal.addEventListener('abort',()=>reject(signal.reason),{once:true}));
  return Response.json({trackName:fresh.title,artistName:fresh.artist,duration:180,plainLyrics:'正常完整歌词'});
 });
 const short=getTrackLyrics(fresh,{budgetMs:25});
 const normal=await getTrackLyrics(fresh);assert.equal(normal.plainLyrics,'正常完整歌词');assert.equal((await short).status,'unavailable');assert.equal(count,2);
});

test('预生成语音失败后，尾奏介绍不能只有文字：播报时补建语音流',async t=>{
 Object.assign(config.fish,{apiKey:'fixture-only',apiBase:'https://tts.invalid',referenceId:''});
 state.setQueue([track]);let speechCalls=0;
 mockIntentFetch(t,async(url,init)=>{
  if(String(url).includes('chat/completions'))return Response.json({choices:[{message:{content:JSON.stringify({say:summary+'测试编号'+track.id,reason:'radio_script'})}}]});
  speechCalls++;return speechCalls===1?new Response('',{status:503}):new Response('ID3-fallback-speech-fixture',{headers:{'content-type':'audio/mpeg'}});
 });
 const next=await prepareNextTrack();assert.equal(next.introAudioUrl,null);
 const message=announceUpcomingTrackIntro();assert.ok(message?.text);
 assert.ok(message.audioUrl,'已有介绍文字却没有可播放语音地址');
 const speech=events.find(e=>e.type==='dj_speech');assert.ok(speech,'介绍必须发出语音事件');
 assert.equal(speech.payload.id,message.id,'播报与文本使用相同 ID 去重');
 assert.equal(speechCalls,2,'预生成失败后必须补建一次语音');
});

test('直接切歌遇到预生成语音为空时，也会补建介绍语音',async t=>{
 Object.assign(config.fish,{apiKey:'fixture-only',apiBase:'https://tts.invalid',referenceId:''});
 state.setQueue([track]);let speechCalls=0;
 mockIntentFetch(t,async(url,init)=>{
  if(String(url).includes('chat/completions'))return Response.json({choices:[{message:{content:JSON.stringify({say:summary+'测试编号'+track.id,reason:'radio_script'})}}]});
  speechCalls++;return speechCalls===1?new Response('',{status:503}):new Response('ID3-fallback-next-fixture',{headers:{'content-type':'audio/mpeg'}});
 });
 await prepareNextTrack();await playNextInQueue();
 const speech=events.find(e=>e.type==='dj_speech');assert.ok(speech?.payload.audioUrl,'切歌介绍不能静默丢播');
});
