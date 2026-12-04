import http from 'node:http';
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import{spawn}from'node:child_process';import{createRequire}from'node:module';
const require=createRequire(import.meta.url);const root=path.resolve(import.meta.dirname,'..');
const qa=fs.mkdtempSync(path.join(os.tmpdir(),'claudio-desktop-qa-'));const data=path.join(qa,'data','radio');fs.mkdirSync(path.join(data,'music'),{recursive:true});fs.mkdirSync(path.join(data,'db'),{recursive:true});
function wave(hz,seconds=45){const rate=22050,count=rate*seconds;const b=Buffer.alloc(44+count*2);b.write('RIFF');b.writeUInt32LE(b.length-8,4);b.write('WAVEfmt ',8);b.writeUInt32LE(16,16);b.writeUInt16LE(1,20);b.writeUInt16LE(1,22);b.writeUInt32LE(rate,24);b.writeUInt32LE(rate*2,28);b.writeUInt16LE(2,32);b.writeUInt16LE(16,34);b.write('data',36);b.writeUInt32LE(count*2,40);for(let i=0;i<count;i++){const t=i/rate,envelope=.2+.7*Math.pow(Math.sin(t*5),2);b.writeInt16LE(Math.round(Math.sin(t*2*Math.PI*hz)*envelope*10000),44+i*2)}return b}
for(const [file,hz]of [['low',100],['high',2400],['third',700]]){fs.writeFileSync(path.join(data,'music',file+'.wav'),wave(hz));fs.writeFileSync(path.join(data,'music',file+'.lrc'),'[00:00.00]测试音频第一句\n[00:03.00]进度拖动同步成功\n[00:08.00]仅用于自动化测试\n')}
fs.writeFileSync(path.join(data,'music','助眠 轻音乐 - 夜间微风.wav'),wave(180));
// Isolated, frequency-specific bursts for the real Web Audio -> GPU regression.
const rhythm=wave(0,45);for(const [start,hz] of [[.7,85],[1.8,650],[2.9,6000]]){for(let i=0;i<Math.round(.32*22050);i++){const t=i/22050,envelope=Math.sin(Math.PI*t/.32)**2;rhythm.writeInt16LE(Math.round(Math.sin(t*Math.PI*2*hz)*envelope*22000),44+(Math.round(start*22050)+i)*2)}}fs.writeFileSync(path.join(data,'music','rhythm.wav'),rhythm);
const track=(file,title,revision)=>({id:'local:'+file+'.wav',title,artist:'Claudio QA',source:'local',url:'/music/'+file+'.wav',durationSec:45,...revision?{playbackRevision:revision}:{}});
fs.writeFileSync(path.join(data,'db','state.json'),JSON.stringify({onboarding:{status:process.env.CLAUDIO_QA_SUITE==='onboarding'?'pending':'skipped',collectedTurns:[],turnCount:0,profileUpdatedAt:null},prefs:{theme:'dark'},nowPlaying:track('low','Low Tide Test',1),playbackRevision:1,queue:[track('high','High Tide Test'),track('third','Third Test')]}));
for(const name of ['Radio Summary','Radio Followup','Initial Third','Initial Fourth']){fs.writeFileSync(path.join(data,'music','Fixture - '+name+'.wav'),wave(330,90));fs.writeFileSync(path.join(data,'music','Fixture - '+name+'.lrc'),'[00:01]告别昨天的路口\n[00:04]带着期待重新出发\n[00:08]远行的风陪着我');}
const serviceCalls={ai:0,tts:0,asr:0,personaRequests:0,userPersonaRequests:0,radioRequests:0,onboardingRequests:0,lastRadioBrief:null,lastTtsText:''};
const fixture=http.createServer(async(req,res)=>{let body=Buffer.alloc(0);for await(const chunk of req)body=Buffer.concat([body,chunk]);
 if(req.url==='/music-fixture.wav'){res.writeHead(200,{'Content-Type':'audio/wav'});res.end(wave(330,90));return}
 if(req.url==='/v1/tts'&&JSON.parse(body.toString()).text.includes('先陪你慢慢放松')){serviceCalls.tts++;const audio=fs.readFileSync(path.join(root,'tests','fixtures','tts-tone.mp3'));await new Promise(r=>setTimeout(r,350));res.writeHead(200,{'Content-Type':'audio/mpeg'});res.write(audio.subarray(0,8192));await new Promise(r=>setTimeout(r,2400));res.end(audio.subarray(8192));return}
 if(req.url==='/v1/tts'){serviceCalls.tts++;serviceCalls.lastTtsText=JSON.parse(body.toString()).text;res.writeHead(200,{'Content-Type':'audio/wav'});res.end(wave(440,2));return}
 if(req.url==='/v1/asr'){serviceCalls.asr++;res.setHeader('Content-Type','application/json');res.end(JSON.stringify({text:'语音链路测试'}));return}
 if(req.url==='/v1/chat/completions'){
  serviceCalls.ai++;
  const request=JSON.parse(body.toString());
  const system=request.messages.find(message=>message.role==='system')?.content||'';
  if(system.includes('审计待发回复')){res.setHeader('Content-Type','application/json');res.end(JSON.stringify({choices:[{message:{content:'{"requiresAction":false}'}}]}));return;}
  if(request.tools?.some(t=>t.function.name==='netease_search_tracks')){
   const history=request.messages.filter(m=>m.role==='tool');let message;
   const automatic=system.includes('本次为队列见底自动续播');
   const musical=automatic||['music-flow','latency','react-agent'].includes(process.env.CLAUDIO_QA_SUITE);
   if(process.env.CLAUDIO_QA_SUITE==='queue-controls'&&!automatic){
    const context=JSON.parse(request.messages[1].content.split('\n当前sessionFocus:')[0]);
    const actions={'把队列第3首移到第1首':{action:'move',position:3,to:1},'删除队列第2首':{action:'remove',position:2},'队列按歌手排序':{action:'sort',by:'artist'},'清空播放队列':{action:'clear'}};
    if(!history.length)message={content:null,tool_calls:[{id:'qa-read',type:'function',function:{name:'get_queue',arguments:'{}'}}]};
    else if(history.length===1){const snapshot=JSON.parse(history[0].content);message={content:null,tool_calls:[{id:'qa-edit',type:'function',function:{name:'manage_queue',arguments:JSON.stringify({...actions[context.userInput],expectedRevision:snapshot.data.queueRevision})}}]};}
    else {const result=JSON.parse(history.at(-1).content);message={content:JSON.stringify({requires:[],say:result.ok?result.data.reply:result.error.message})};}
   }else 
   if(!musical)message={content:JSON.stringify({requires:[],say:'语音链路已经接通。'})};
   else if(!history.length)message={content:null,tool_calls:[{id:'qa-search',type:'function',function:{name:'netease_search_tracks',arguments:JSON.stringify({query:'QA selection',limit:6})}}]};
   else{
    const previous=JSON.parse(history.at(-1).content);
    if(history.at(-1).tool_call_id==='qa-search'&&previous.ok){const rows=Array.isArray(previous.data)?previous.data:previous.data.tracks;message={content:null,tool_calls:[{id:'qa-play',type:'function',function:{name:automatic?'playback_queue_next':'playback_replace_and_play',arguments:JSON.stringify({tracks:rows.map(({id})=>({id})),...(automatic?{}:{reason:'QA verified selection'})})}}]};}
    else message={content:JSON.stringify({requires:previous.ok?['playback']:[],say:previous.ok?'已按你的要求完成切换。现在听这批核实后的音乐。':previous.error?.message||'音乐服务连接失败，当前音乐保持不变。'})};
   }
   res.setHeader('Content-Type','text/event-stream');const raw=JSON.stringify(message);if(message.tool_calls){res.end('data: '+JSON.stringify({choices:[{delta:message}]})+'\n\ndata: [DONE]\n\n');return;}
   const text=message.content,split=text.indexOf('。')+1;res.write('data: '+JSON.stringify({choices:[{delta:{content:text.slice(0,split>0?split:10)}}]})+'\n\n');await new Promise(r=>setTimeout(r,180));res.end('data: '+JSON.stringify({choices:[{delta:{content:text.slice(split>0?split:10)}}]})+'\n\ndata: [DONE]\n\n');return;
  }
  if(system.includes('你是意图分类器')){
   const text=JSON.parse(request.messages.at(-1).content).input;
   const wants=/流式延迟|推荐/.test(text)&&!text.includes('别换歌');
   const result={intent:wants?'RECOMMEND':'CHAT',confidence:.95,entities:{artists:[],tracks:[],playlist_keywords:[],mood:'',scene:'',sentiment:'neutral'},explicit_play:wants};
   res.setHeader('Content-Type','application/json');res.end(JSON.stringify({choices:[{message:{content:JSON.stringify(result)}}]}));return;
  }
  if(system.includes('# Claudio — 私人电台身份')&&system.includes('应用执行契约')&&system.includes('用户自定义人格')&&!system.includes('活人老友'))serviceCalls.personaRequests++;
  if(system.includes('称呼我小林，回答简洁直接。'))serviceCalls.userPersonaRequests++;
  const prompt=request.messages.at(-1).content;
  const input=prompt.match(/^用户输入: (.*)$/m)?.[1]||'';
  if(system.includes('建档采集') || system.includes('建档整理') || system.includes('首份时区定制歌单')){
   serviceCalls.onboardingRequests++;
   let result;
   if(system.includes('首份时区定制歌单'))result={playlist_title:'此刻的温柔电台',playlist_reason:'结合当前时段与刚保存的听歌偏好',closing_say:'小林，档案存好了。',tracks:['Radio Summary','Radio Followup','Initial Third','Initial Fourth'].map(title=>({artist:'Fixture',title,reason:'柔和的旋律适合此刻安静听歌'}))};
   else if(system.includes('建档整理'))result={profile:{nickname:'小林',routines:['晚上听歌'],hobbies:['摄影'],favorite_artists:['王菲'],favorite_genres:['民谣'],favorite_languages:['中文'],favorite_moods:['舒缓'],dislikes:['重金属'],companion_style:'话少一点',summary:'喜欢摄影与晚间民谣'},files:{profile_md:'# 用户档案\n昵称：小林；爱好摄影',taste_md:'# 音乐审美与偏好\n喜欢王菲与民谣，避开重金属',routines_md:'# 日常作息与听歌场景\n晚上听歌',mood_rules_md:'# 情绪与陪伴规则\n话少一点'},closing_say:'小林，偏好已经存好了，以后照你的口味来。',first_song_query:''};
   else {const count=JSON.parse(prompt).turnCount;result={say:count?'平常爱听什么歌，不想听什么？':'你好呀，怎么称呼你？常在什么时候听歌？',done:count>=2,skip:false,missing_fields:count?['music_dislikes']:['nickname']};}
   res.setHeader('Content-Type','application/json');res.end(JSON.stringify({choices:[{message:{content:JSON.stringify(result)}}]}));return;
  }

  let decision={depth_level:'L1',intent:'chat_only',emotion:{valence:'neutral',energy:'steady',label:'测试'},say:'语音链路已经接通。',actions:[],play:[],reason:'fixture',segue:'talkover'};
  if(input==='我人格变了 我想听激情一点的'||input==='我想听激情一点的')decision={...decision,say:'想听激情一点的，这就换。稍等一下，我去找几首带劲的。',play:[],actions:[]};
  if(system.includes('曲目播报写作任务')){serviceCalls.radioRequests++;serviceCalls.lastRadioBrief=JSON.parse(prompt.replace(/^曲目资料: /,''));decision={...decision,say:'歌词把告别和重新出发连在了一起，可以留意其中从不舍走向期待的转折。',reason:'radio_script_fixture'};}
  if(input==='流式延迟测试，请推荐轻音乐'){
   decision={...decision,say:'先陪你慢慢放松。音乐核实后就接着放。',intent:'mood_curate',actions:[{type:'play_after_tts'}],play:[{title:'Latency Fixture',artist:'Latency Artist'}]};
   const raw=JSON.stringify({say:decision.say,...decision}),split=raw.indexOf('depth_level');
   await new Promise(r=>setTimeout(r,600));res.writeHead(200,{'Content-Type':'text/event-stream'});res.write('data: '+JSON.stringify({choices:[{delta:{content:raw.slice(0,split)}}]})+'\n\n');await new Promise(r=>setTimeout(r,1800));res.end('data: '+JSON.stringify({choices:[{delta:{content:raw.slice(split)}}]})+'\n\ndata: [DONE]\n\n');return;
  }
  if(input==='我一无所有，不想换歌')decision={...decision,depth_level:'L3',say:'今天具体出了什么事？'+'说'.repeat(90)};
  if(input.includes('先别换歌'))decision={...decision,intent:'mood_curate',say:'接下来给你换上新歌。',actions:[{type:'play_now'}],play:[{query:'不该搜索的歌曲'}]};
  if(input==='声音小一点')decision={...decision,intent:'playback_control',say:'再轻一点。',actions:[{type:'volume',payload:{delta:-0.1}}]};
  if(input==='记住我喜欢木吉他')decision={...decision,intent:'memory_update',say:'记下了，以后会参考。',actions:[{type:'remember_taste'}]};
  res.setHeader('Content-Type','application/json');res.end(JSON.stringify({choices:[{message:{content:JSON.stringify(decision)}}]}));return;
 }
 res.setHeader('Content-Type','application/json');res.end(JSON.stringify(serviceCalls));
});
await new Promise(resolve=>fixture.listen(0,'127.0.0.1',resolve));
const env={...process.env,CLAUDIO_TEST_PARENT_PID:String(process.pid),CLAUDIO_TEST_SERVICES:'http://127.0.0.1:'+fixture.address().port,CLAUDIO_DESKTOP_SMOKE:'1',CLAUDIO_DESKTOP_DATA:path.join(qa,'data'),CLAUDIO_DESKTOP_REPORT:path.join(qa,'report.json'),CLAUDIO_DESKTOP_SMOKE_MODULE:path.join(root,'desktop',process.env.CLAUDIO_QA_SUITE==='queue-controls'?'queue-controls-smoke.cjs':process.env.CLAUDIO_QA_SUITE==='lyrics-settings'?'lyrics-settings-smoke.cjs':process.env.CLAUDIO_QA_SUITE==='music-flow'?'music-flow-smoke.cjs':process.env.CLAUDIO_QA_SUITE==='immersive'?'immersive-stage-smoke.cjs':process.env.CLAUDIO_QA_SUITE==='orbit'?'orbit-smoke.cjs':process.env.CLAUDIO_QA_SUITE==='speech-recovery'?'speech-recovery-smoke.cjs':process.env.CLAUDIO_QA_SUITE==='lyrics-input'?'lyrics-interaction-smoke.cjs':process.env.CLAUDIO_QA_SUITE==='compact'?'compact-ui-smoke.cjs':process.env.CLAUDIO_QA_SUITE==='latency'?'latency-smoke.cjs':process.env.CLAUDIO_QA_SUITE==='onboarding'?'onboarding-smoke.cjs':process.env.CLAUDIO_QA_SUITE==='hover-input'?'ui-polish-smoke.cjs':process.env.CLAUDIO_QA_SUITE==='hover-stability'?'hover-stability-smoke.cjs':process.env.CLAUDIO_QA_SUITE==='hover-panels'?'panel-hover-smoke.cjs':process.env.CLAUDIO_QA_SUITE==='lyrics-drag'?'lyrics-drag-smoke.cjs':'smoke.cjs')};delete env.ELECTRON_RUN_AS_NODE;
// Keep GPU assertions deterministic when the test window is covered by another app. Test-only: production launch flags are unchanged.
const packaged=process.argv[2];const args=[...(packaged?[]:[root]),'--disable-backgrounding-occluded-windows'];
// Exercise native/CSS coordinate stability at Windows fractional display scales.
const qaScale=Number(process.env.CLAUDIO_QA_DEVICE_SCALE);
if(Number.isFinite(qaScale)&&qaScale>=1&&qaScale<=2)args.push('--force-device-scale-factor='+qaScale);const child=spawn(packaged||require('electron'),args,{env,stdio:'inherit',windowsHide:true});
child.on('exit',code=>{fixture.closeAllConnections();fixture.close();console.log('Desktop report: '+env.CLAUDIO_DESKTOP_REPORT);if(fs.existsSync(env.CLAUDIO_DESKTOP_REPORT))console.log(fs.readFileSync(env.CLAUDIO_DESKTOP_REPORT,'utf8'));process.exitCode=code||(!fs.existsSync(env.CLAUDIO_DESKTOP_REPORT)||!JSON.parse(fs.readFileSync(env.CLAUDIO_DESKTOP_REPORT,'utf8')).ok?1:0)});

child.on('error',error=>{console.error(error);fixture.closeAllConnections();fixture.close();process.exitCode=1});
