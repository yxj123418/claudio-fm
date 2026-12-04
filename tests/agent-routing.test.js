import {mockIntentFetch} from './helpers/intent-fixture.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'claudio-agent-contract-'));
process.env.CLAUDIO_DATA_DIR = dir; process.env.CLAUDIO_ENV_PATH = path.join(dir,'.env'); process.env.STATE_DB_PATH = path.join(dir,'state.json');
const {handleChatIntent, prepareNextTrack, announceUpcomingTrackIntro} = await import('../server/router.js');
const {state, StateStore} = await import('../server/state.js');
const {config} = await import('../server/config.js');
const {streamHub} = await import('../server/ws.js');
const {ncmClient} = await import('../server/ncm-service.js');
const {assembleContextWindow} = await import('../server/context.js');
const original = {id:'local:original.wav',title:'原歌曲',artist:'原歌手',url:'/music/original.wav',source:'local',durationSec:200};
let brain, calls, events;
const cue = {query:'测试新歌 测试歌手',title:'测试新歌',artist:'测试歌手'};
test.beforeEach(t => {
  state.data = new StateStore(path.join(dir,'initial')).data;
  state.setNowPlaying(original); state.setQueue([]);
  Object.assign(config.deepseek,{channel:'custom',apiBase:'http://fixture.test/v1',apiKey:'fixture',model:'fixture'});
  config.fish.apiKey='';config.weather.apiKey='';config.feishu.appId='';config.music.provider='netease';config.ncm.cookie='';
  brain={intent:'chat_only',say:'我在，慢慢说。',actions:[],play:[]};calls={ai:0,search:0,tts:0,ttsTexts:[]};events=[];
  t.mock.method(streamHub,'broadcast',(type,payload)=>events.push({type,payload}));
  t.mock.method(ncmClient,'request',async (name) => {
    if(name === 'cloudsearch') {calls.search++; return {result:{songs:[{id:941023,name:'测试新歌',ar:[{name:'测试歌手'}],dt:180000}]}};}
    if(name === 'song_url_v1') return {data:[{url:'https://m1.music.126.net/fixture.mp3',code:200}]};
    return {};
  });
  mockIntentFetch(t,async (url, init) => {
    if(String(url).includes('chat/completions')) {calls.ai++;calls.lastBrainRequest=JSON.parse(init.body); return Response.json({choices:[{message:{content:JSON.stringify(brain)}}]});}
    if(String(url).includes('/v1/tts')) {calls.tts++;calls.lastTtsRequest=JSON.parse(init.body);calls.ttsTexts.push(calls.lastTtsRequest.text);events.push({type:'synthesize'});return new Response('ID3fixture-audio',{headers:{'content-type':'audio/mpeg'}});}
    return new Response('ID3fixture-audio',{headers:{'content-type':'audio/mpeg'}});
  });
});
test('快速暂停、继续、音量、安静不消耗模型/TTS额度且确实发布控制', async () => {
  for (const [input,type] of [['暂停','pause'],['继续','resume'],['/vol 0','volume']]) {
    const result=await handleChatIntent(input);assert.equal(result.controls[0].type,type);assert.equal(result.nowPlaying.id,original.id);
  }
  assert.equal(calls.ai,0);assert.equal(calls.tts,0);assert.equal(state.getPrefs().volume,0);assert.equal(state.getPrefs().quietRadio,false);
});
test('模型想换歌也不能越过用户“先别换歌”',async()=>{
  brain={intent:'mood_curate',say:'接下来给你换上新歌。',actions:[{type:'play_now'}],play:[cue]};
  const result=await handleChatIntent('先别换歌，我就想跟你说说话');
  assert.equal(calls.ai,1);assert.equal(calls.search,0);assert.equal(result.nowPlaying.id,original.id);assert.equal(result.toolResults.some(t=>t.effect==='playback'),false);
});
test('只给 play 不给动作不会暗中搜歌或清空队列',async()=>{
  state.setQueue([{...original,id:'queued'}]);
  brain={intent:'mood_curate',say:'聊聊今天吧。',actions:[],play:[cue]};
  await handleChatIntent('今天怎么样');assert.equal(calls.search,0);assert.equal(state.getQueue()[0].id,'queued');
});
test('新双通道命中音轨立即播放，不再等待话落切歌',async()=>{
  config.fish.apiKey='fixture';brain={intent:'mood_curate',say:'先放松一下，听点轻柔的新歌。',actions:[{type:'play_after_tts'}],play:[cue]};
  const result=await handleChatIntent('今晚好累，想听点安静的');
  assert.equal(result.nowPlaying.title,'测试新歌');assert.equal(result.speech,null);
  assert.equal(result.intent,'AGENT');assert.equal(state.getQueue().length,0);assert.ok(calls.search>=1);
});
test('播放与音量先执行，再播出基于真实结果的语音',async()=>{
  config.fish.apiKey='fixture';brain={intent:'mixed',say:'测试歌手的测试新歌，这次马上切换，也轻一点。',actions:[{type:'volume',payload:{delta:-0.1}},{type:'play_now'}],play:[cue]};
  const result=await handleChatIntent('这首太吵了，换一首，声音也小一点');
  assert.equal(result.nowPlaying.title,'测试新歌');assert.equal(state.getPrefs().volume,0.65);
  assert.ok(events.findIndex(e=>e.type==='synthesize') > events.findIndex(e=>e.type==='now_playing'));
});
test('复合意图不再把原话当作事实保存，保留本地喜欢并正常选歌',async()=>{
  fs.mkdirSync(config.paths.userDir,{recursive:true});const file=path.join(config.paths.userDir,'taste.md');fs.writeFileSync(file,'用户原有偏好');
  brain={intent:'mixed',say:'记下来了。',actions:[{type:'like_current'},{type:'remember_taste',payload:{text:'模型伪造偏好'}},{type:'play_now'}],play:[cue]};
  const input='这首不错，记下我喜欢木吉他，再换一首安静的';const result=await handleChatIntent(input);
  const memory=state.getAgentMemory();assert.equal(memory.tasteNotes.length,0);assert.equal(memory.likedTracks[0].id,original.id);
  assert.equal(fs.readFileSync(file,'utf8'),'用户原有偏好');assert.ok(result.toolResults.some(t=>t.name==='control_player'&&t.ok));assert.equal(result.nowPlaying.title,'测试新歌');
});
test('明确刚才那首记上一首，而不是本条正在播放的歌',async()=>{
  state.setNowPlaying({...original,id:'local:second',title:'第二首'});
  brain={intent:'memory_update',say:'记住。',actions:[{type:'like_current',payload:{target:'previous'}}],play:[]};
  await handleChatIntent('刚才那首不错，帮我记下');assert.equal(state.getAgentMemory().likedTracks[0].id,original.id);
});
test('安静模式跨保存恢复；已预取语音也不会继续播报',async()=>{
  config.fish.apiKey='fixture';brain={say:'已开启安静模式。',nativeTools:[['control_player',{action:'quiet',enabled:true}]]};await handleChatIntent('安静听歌');brain={say:'我在听。'};
  state.setQueue([{...original,id:'queued',introSay:'不应播放',introAudioUrl:'/tts/old.mp3'}]);
  assert.equal(announceUpcomingTrackIntro(),null);assert.equal(new StateStore(state.filePath).getPrefs().quietRadio,true);
  await handleChatIntent('我今天有点烦');assert.equal(calls.tts,0);assert.ok(!events.some(e=>e.type==='dj_speech'));
});
test('自动预取无模型动作也会实际检索，不编造歌曲且不提前打断当前歌',async()=>{
  const result=await prepareNextTrack();assert.equal(result.title,cue.title);assert.equal(state.getQueue().length,1);assert.ok(calls.search>0);assert.ok(!events.some(e=>e.type==='now_playing')); 
});
test('入队动作只追加不换歌且不丢已有队列',async()=>{
  state.setQueue([{...original,id:'queued'}]);brain={intent:'mood_curate',say:'放到后面听。',actions:[{type:'enqueue'}],play:[cue]};
  await handleChatIntent('把柔和一点的留到下一首');assert.equal(state.getNowPlaying().id,original.id);assert.equal(state.getQueue().length,2);
});
test('行为反馈去重、拒绝旧曲目，记忆与情绪能进入后续上下文',async()=>{
  state.setEmotion({valence:'low',energy:'calm',label:'疲惫'});
  const event={type:'track_skipped_early',trackId:original.id,playbackRevision:state.getPlaybackRevision(),playedSeconds:8};
  assert.ok(state.recordListeningEvent(event));assert.equal(state.recordListeningEvent(event),null);
  assert.equal(state.recordListeningEvent({...event,trackId:'wrong'}),null);
  const context=await assembleContextWindow({userInput:'换一首刚才那种但要中文'});
  assert.equal(context.fragments.memory.lastTrack.title,'原歌曲');assert.equal(context.fragments.memory.lastEmotion.label,'疲惫');
  assert.equal(context.fragments.memory.events.length,1);assert.equal(context.fragments.environment.timeZone,'Asia/Shanghai');
});

test('用户拒绝记录或表达讨厌时不能误记成喜欢',async()=>{
  brain={say:'好的，不保存。',nativeTools:[]};
  await handleChatIntent('不要记住这首，我不喜欢');
  assert.deepEqual(state.getAgentMemory().likedTracks,[]);assert.deepEqual(state.getAgentMemory().tasteNotes,[]);
});
test('旧模型回复晚于新指令时不能反向覆盖播放器',async t=>{
  let finish;const pending=new Promise(resolve=>{finish=resolve});
  mockIntentFetch(t,async(url)=>{if(!String(url).includes('chat/completions'))return new Response('ID3fixture',{headers:{'Content-Type':'audio/mpeg'}});await pending;return Response.json({choices:[{message:{content:JSON.stringify({intent:'mood_curate',say:'旧的选歌。',actions:[{type:'play_now'}],play:[cue]})}}]})});
  const old=handleChatIntent('来点温柔的音乐');
  await new Promise(resolve=>setImmediate(resolve));
  await handleChatIntent('暂停');finish();const result=await old;
  assert.equal(result.route,'superseded');assert.equal(state.getNowPlaying().id,original.id);assert.equal(state.getPrefs().playbackPaused,true);
});

test('等待模型时用户已换曲，旧音乐决策不能覆盖新曲',async t=>{
  let finish;const pending=new Promise(resolve=>{finish=resolve});
  mockIntentFetch(t,async(url)=>{if(!String(url).includes('chat/completions'))return new Response('ID3fixture',{headers:{'Content-Type':'audio/mpeg'}});await pending;return Response.json({choices:[{message:{content:JSON.stringify({intent:'mood_curate',say:'旧的选歌。',actions:[{type:'play_now'}],play:[cue]})}}]})});
  const old=handleChatIntent('来点温柔的音乐');
  await new Promise(resolve=>setImmediate(resolve));
  state.setNowPlaying({...original,id:'local:new',title:'手动新选择'});finish();
  const result=await old;assert.equal(result.route,'superseded');assert.equal(state.getNowPlaying().title,'手动新选择');
});


test('真实聊天入口保留人格和职责，遵守新路由60字短回复协议',async()=>{
 config.fish.apiKey='fixture';state.updatePrefs({userPersona:'称呼我小林，表达直接，不用比喻。'});
 brain={depth_level:'L3',intent:'chat_only',emotion:{valence:'low',energy:'calm',label:'低落'},say:'今天具体出了什么事？'+'说'.repeat(90),actions:[],play:[]};
 const result=await handleChatIntent('我一无所有，不想换歌');
 assert.equal(result.intent,'AGENT');
 assert.ok(brain.say.startsWith(result.message.text));
 assert.ok(Array.from(result.message.text).length<=600);
 assert.equal(calls.ttsTexts.join(''),result.message.text);
 assert.equal(state.getRecentMessages(1)[0].text,result.message.text);
 const system=calls.lastBrainRequest.messages.find(message=>message.role==='system').content;
 assert.match(system,/# Claudio — 私人电台身份/);
 assert.match(system,/称呼我小林/);
 assert.match(system,/先执行，再说话/);
 assert.match(system,/称呼我小林/);
 assert.doesNotMatch(system,/活人老友|十年死党|约 40–90 字/);
 assert.equal(calls.search,0);assert.equal(result.nowPlaying.id,original.id);
});

test('模型只聊天但用户明确要求助眠时，仍执行场景搜索并报告实际曲目',async()=>{
 brain={intent:'chat_only',say:'早点休息。',actions:[],play:[]};
 const result=await handleChatIntent('睡觉时候不应该放点催眠的吗');
 assert.equal(calls.ai,1);assert.ok(calls.search>0);assert.equal(result.nowPlaying.title,'测试新歌');
 assert.match(result.message.text,/测试歌手/);assert.match(result.message.text,/测试新歌/);
});
test('场景选曲的模型指定歌曲不可用时，扩大为同场景检索而不是放弃',async()=>{
 brain={intent:'mood_curate',say:'播放不存在的歌曲。',actions:[{type:'play_now'}],play:[{title:'不存在的助眠歌',artist:'不存在的歌手',query:'不存在的助眠歌'}]};
 const result=await handleChatIntent('睡前放点催眠音乐');
 assert.ok(calls.search>=1);assert.equal(result.nowPlaying.title,'测试新歌');
 assert.doesNotMatch(result.message.text,/不存在|未找到/);
});
test('普通失眠倾诉及明确不换歌，不能被场景词误触发',async()=>{
 for(const text of ['最近总是睡不着','先别换歌，我想聊聊睡觉的事','不要放催眠音乐','睡觉不应该放催眠音乐']){
  const result=await handleChatIntent(text);assert.equal(result.nowPlaying.id,original.id);
 }
 assert.equal(calls.search,0);
});
test('全部场景搜索失败时不改当前歌和队列、不虚报已播放',async t=>{
 t.mock.method(ncmClient,'request',async()=>{calls.search++;return {result:{songs:[]}}});
 state.setQueue([{...original,id:'keep-queued'}]);
 const result=await handleChatIntent('睡前放点催眠音乐');
 assert.ok(calls.search>=2);assert.equal(result.nowPlaying.id,original.id);
 assert.equal(state.getQueue()[0].id,'keep-queued');assert.match(result.message.text,/未取得/);
});
test('清空用户人格后下一次请求只发送电台身份，历史仍被保留',async()=>{
 state.updatePrefs({userPersona:'称呼我小林'});await handleChatIntent('你好');
 state.updatePrefs({userPersona:''});await handleChatIntent('再聊聊');
 const system=calls.lastBrainRequest.messages[0].content;
 assert.match(system,/用户未设定人格/);assert.doesNotMatch(system,/称呼我小林/);
 assert.ok(state.getRecentMessages(10).some(message=>message.text==='你好'));
});

test('流式结束时展示实际记忆操作确认，不丢弃执行层补充文本',async()=>{
 brain={intent:'memory_update',say:'我记下了。',actions:[{type:'remember_taste'}],play:[]};
 const result=await handleChatIntent('记住我喜欢钢琴');assert.equal(result.message.text,'我记下了。');assert.equal(state.getAgentMemory().tasteNotes.length,0);
});
