const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');const {pathToFileURL}=require('node:url');
const delay=ms=>new Promise(r=>setTimeout(r,ms));
exports.runSmoke=async({app,mainWindow,origin,token})=>{
 const checks=[],out=process.env.CLAUDIO_DESKTOP_REPORT,js=code=>mainWindow.webContents.executeJavaScript(code,true);
 const check=(name,value)=>{assert.ok(value,name);checks.push(name)};
 const wait=async code=>{for(let i=0;i<160;i++){if(await js(code))return;await delay(100)}throw Error('timeout: '+code)};
 const post=async(route,body)=>{const res=await fetch(origin+route,{method:'POST',headers:{'X-Claudio-Token':token,'Content-Type':'application/json'},body:JSON.stringify(body)});assert.equal(res.status,200);return res.json()};
 const mod=async file=>import(pathToFileURL(path.join(app.getAppPath(),'server',file)).href);
 const {ncmClient}=await mod('ncm-service.js'),{traceSnapshot}=await mod('perf.js');const original=ncmClient.request,nativeFetch=globalThis.fetch;let searchFinished=false;
 try{
  ncmClient.request=async(name)=>{if(name==='cloudsearch'||name==='search'){await delay(2500);searchFinished=true;return {result:{songs:[{id:8457123,name:'Latency Fixture',ar:[{name:'Latency Artist'}],dt:90000}]}}}if(name==='song_url_v1')return {data:[{url:'https://m1.music.126.net/latency-qa.wav',code:200}]};return {lrc:{lyric:'[00:00.00]测试歌词'}}};
  globalThis.fetch=(url,init)=>String(url).includes('m1.music.126.net/latency-qa.wav')?nativeFetch(process.env.CLAUDIO_TEST_SERVICES+'/music-fixture.wav',init):nativeFetch(url,init);
  const {activateTrack}=await mod('router.js');await activateTrack({id:'ncm:8457122',title:'现有测试音乐',artist:'Claudio QA',source:'ncm',url:'/api/music/stream/ncm/8457122',durationSec:90});
  await delay(150);
  await post('/api/config',{deepseek:{channel:'custom',apiBase:process.env.CLAUDIO_TEST_SERVICES+'/v1',model:'fixture',apiKey:'fixture'},fish:{apiBase:process.env.CLAUDIO_TEST_SERVICES,apiKey:'fixture'}});
  await post('/api/prefs',{quietRadio:false,autoDj:false,playbackPaused:false,volume:0.75});
  await wait("!!document.getElementById('chat-form')");await js("document.getElementById('music-audio').play();window.__latency={};const a=document.getElementById('tts-audio');a.addEventListener('playing',()=>{window.__latency.firstPlaying??=performance.now()-window.__latency.start;window.__latency.duckedVolume??=document.getElementById('music-audio').volume});window.__latency.start=performance.now();document.getElementById('chat-input').value='流式延迟测试，请推荐轻音乐';document.getElementById('chat-form').requestSubmit()");
  await wait("window.__latency.firstPlaying>0");await delay(400);const before=await js("({...window.__latency,traceId:document.getElementById('tts-audio').dataset.traceId,duckedVolume:document.getElementById('music-audio').volume,text:document.getElementById('chat-log').textContent})");
  check('工具完成后真实桌面播放器及时触发首次playing',before.firstPlaying<6500);check('首次出声前歌曲检索已经完成',searchFinished);check('出声时音乐已ducking且没有静音',before.duckedVolume>0&&before.duckedVolume<0.75);check('首句文字同步显示',before.text.includes('已按你的要求'));
  await wait("!document.querySelector('#chat-form [type=submit]').disabled");await wait("document.getElementById('track-title').textContent.includes('Latency Fixture')");check('检索完成即切到已验证曲目，不等语音结束',searchFinished);await wait("document.getElementById('tts-audio').paused");
  const trace=traceSnapshot(before.traceId);check('前端首批可播数据与真实playing均回传trace',trace.t_total_to_audio>0&&trace.t_frontend_playing>0);check('上下文组装小于10ms',trace.t_context<10);check('流式首token早于LLM全文',trace.t_llm_ttft<trace.t_llm_total);
  await wait("Math.abs(document.getElementById('music-audio').volume-.75)<.03");
  check('语音结束后恢复音乐音量',await js("Math.abs(document.getElementById('music-audio').volume-.75)<.03"));
  // A separate conversational fixture catches the no-tools path that the music
  // fixture above cannot exercise. No real AI/TTS service or user profile is used.
  let fullAuditFinished=false,greetingCalls=0;
  const greetingLead='下午好呀。',greetingTail='今天想聊点什么？';
  globalThis.fetch=async(url,init)=>{
   if(String(url).endsWith('/v1/chat/completions')){
    const body=JSON.parse(init.body),system=body.messages[0]?.content||'';
    if(system.includes('审计待发回复')){
     const draft=JSON.parse(body.messages.at(-1).content).draft;
     await delay(draft===greetingLead?100:1100);if(draft!==greetingLead)fullAuditFinished=true;
     return new Response(JSON.stringify({choices:[{message:{content:'{"requiresAction":false}'}}]}),{headers:{'Content-Type':'application/json'}});
    }
    if(system.includes('统一ReAct')){
     greetingCalls++;
     return new Response(new ReadableStream({async start(c){
      const part=text=>c.enqueue(Buffer.from('data: '+JSON.stringify({choices:[{delta:{content:text}}]})+'\n\n'));
      part('{"requires":[],"say":"'+greetingLead);await delay(350);part(greetingTail+'"}');c.enqueue(Buffer.from('data: [DONE]\n\n'));c.close();
     }}),{headers:{'Content-Type':'text/event-stream'}});
    }
   }
   return nativeFetch(url,init);
  };
  await js("window.__greeting={start:performance.now()};document.getElementById('tts-audio').addEventListener('playing',()=>{window.__greeting.firstPlaying??=performance.now()-window.__greeting.start});document.getElementById('chat-input').value='下午好啊';document.getElementById('chat-form').requestSubmit()");
  await wait("window.__greeting.firstPlaying>0");
  check('普通问候首句真实playing不等尾段审核',!fullAuditFinished);
  check('普通问候首句已显示',await js("document.getElementById('chat-log').textContent.includes('下午好呀。')"));
  await wait("!document.querySelector('#chat-form [type=submit]').disabled");
  const greeting=await js("({...window.__greeting,traceId:document.getElementById('tts-audio').dataset.traceId})"),greetingTrace=traceSnapshot(greeting.traceId);
  check('普通问候只走一轮主模型且不触发音乐工具',greetingCalls===1);
  check('普通问候文字比尾段审核至少早500ms',greetingTrace.t_first_text+500<greetingTrace.t_speech_audit_ready);
  check('主模型与审核耗时分别记录',greetingTrace.t_llm_total<greetingTrace.t_speech_audit_llm_total);
  // Exercise the user's exact recommendation path through packaged HTTP/WS.
  const {state}=await mod('state.js'),beforeRecommendation=state.getNowPlaying().id;
  await post('/api/prefs',{quietRadio:true});let recommendationTurns=0;
  ncmClient.request=async name=>{if(['cloudsearch','search'].includes(name))return {result:{songs:[{id:8457123,name:'Latency Fixture',ar:[{name:'Latency Artist'}],dt:90000}]}};if(name==='song_url_v1')return {data:[{url:'https://m1.music.126.net/latency-qa.wav',code:200}]};return {lrc:{lyric:'[00:00.00]测试歌词'}};};
  const tool=(id,name,args)=>({content:null,tool_calls:[{id,type:'function',function:{name,arguments:JSON.stringify(args)}}]});
  const synth=message=>new Response('data: '+JSON.stringify({choices:[{delta:message}]})+'\n\ndata: [DONE]\n\n',{headers:{'Content-Type':'text/event-stream'}});
  globalThis.fetch=async(url,init)=>{
   if(String(url).endsWith('/v1/chat/completions')){
    const body=JSON.parse(init.body);
    if((body.messages[0]?.content||'').includes('审计待发回复'))return synth({content:'{"requiresAction":false}'});
    if(!(body.messages[0]?.content||'').includes('统一ReAct'))return nativeFetch(url,init);
    recommendationTurns++;
    if(recommendationTurns===1)return synth(tool('focus','update_session_focus',{mode:'merge',activeTheme:'中英文说唱'}));
    if(recommendationTurns===2)return synth(tool('state','get_queue',{}));
    if(recommendationTurns===3)return synth(tool('zh','netease_search_tracks',{query:'中文说唱'}));
    if(recommendationTurns===4)return synth(tool('en','netease_search_tracks',{query:'English rap'}));
    if(recommendationTurns===5)return synth(tool('stage','stage_candidates',{label:'中英文说唱',tracks:[{id:'ncm:8457123'}],reason:'已核实的推荐'}));
    // Deliberately violate tool_choice:none. This action must never execute.
    return synth(tool('bad-final','playback_replace_and_play',{tracks:[{id:'ncm:8457123'}],reason:'must not execute'}));
   }
   if(String(url).includes('m1.music.126.net/latency-qa.wav'))return nativeFetch(process.env.CLAUDIO_TEST_SERVICES+'/music-fixture.wav',init);
   return nativeFetch(url,init);
  };
  await js("document.getElementById('chat-input').value='再推荐一些类似的说唱，中文英文都行';document.getElementById('chat-form').requestSubmit()");
  await wait("!document.querySelector('#chat-form [type=submit]').disabled");
  await wait("document.getElementById('chat-log').textContent.includes('Latency Fixture')");
  const recommendationText=await js("document.getElementById('chat-log').textContent");
  check('中英文多步推荐完成六轮而不误报预算',recommendationTurns===6&&!recommendationText.includes('模型超出工具执行预算'));
  check('异常收口仍显示真实候选',state.getPendingCandidates()?.tracks[0]?.id==='ncm:8457123'&&recommendationText.includes('回复整理未完成'));
  check('最终非法工具不重复切歌',state.getNowPlaying().id===beforeRecommendation);
  fs.writeFileSync(out,JSON.stringify({ok:true,checks,latency:{browserFirstPlayingMs:before.firstPlaying,...trace},greeting:{browserFirstPlayingMs:greeting.firstPlaying,...greetingTrace},recommendation:{modelTurns:recommendationTurns,candidateCount:state.getPendingCandidates()?.tracks.length,currentTrackUnchanged:state.getNowPlaying().id===beforeRecommendation}},null,2));console.log('DESKTOP_LATENCY_OK '+out);
 }catch(error){fs.writeFileSync(out,JSON.stringify({ok:false,checks,error:error.stack},null,2));throw error}
 finally{ncmClient.request=original;globalThis.fetch=nativeFetch}
};
