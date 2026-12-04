const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {pathToFileURL}=require('node:url');
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
function wave(seconds=.13){const rate=22050,count=Math.floor(rate*seconds),bytes=Buffer.alloc(44+count*2);bytes.write('RIFF');bytes.writeUInt32LE(bytes.length-8,4);bytes.write('WAVEfmt ',8);bytes.writeUInt32LE(16,16);bytes.writeUInt16LE(1,20);bytes.writeUInt16LE(1,22);bytes.writeUInt32LE(rate,24);bytes.writeUInt32LE(rate*2,28);bytes.writeUInt16LE(2,32);bytes.writeUInt16LE(16,34);bytes.write('data',36);bytes.writeUInt32LE(count*2,40);for(let i=0;i<count;i++)bytes.writeInt16LE(Math.round(Math.sin(i/rate*Math.PI*440)*5000),44+i*2);return bytes}
exports.runSmoke=async({app,mainWindow,origin,token})=>{
 const checks=[],out=process.env.CLAUDIO_DESKTOP_REPORT,js=code=>mainWindow.webContents.executeJavaScript(code,true);
 const check=(name,value)=>{assert.ok(value,name);checks.push(name)};
 const wait=async code=>{for(let i=0;i<200;i++){if(await js(code))return;await delay(50)}throw Error('timeout: '+code)};
 const mod=file=>import(pathToFileURL(path.join(app.getAppPath(),'server',file)).href);
 const post=async(route,body)=>{const response=await fetch(origin+route,{method:'POST',headers:{'X-Claudio-Token':token,'Content-Type':'application/json'},body:JSON.stringify(body)});assert.equal(response.status,200);return response.json()};
 const {createSpeechStream,settleSpeechStreams,streamStats}=await mod('tts-stream.js'),{streamHub}=await mod('ws.js'),{state}=await mod('state.js'),{announceUpcomingTrackIntro,playNextInQueue}=await mod('router.js');
 const {ncmClient}=await mod('ncm-service.js');const originalNcm=ncmClient.request;
 const nativeFetch=globalThis.fetch;let requests=0,failNext=false;
 try{
  ncmClient.request=async name=>name==='song_url_v1'?{data:[{url:'https://m1.music.126.net/fixture.wav',code:200}]}:{lrc:{lyric:'[00:00.00]隔离测试歌词'}};
  if(process.env.CLAUDIO_EXPECTED_ASAR_SHA256)check('实际运行归档与已审计修复包一致',require('node:crypto').createHash('sha256').update(require('original-fs').readFileSync(app.getAppPath())).digest('hex')===process.env.CLAUDIO_EXPECTED_ASAR_SHA256);
  await post('/api/config',{fish:{apiBase:'https://speech-fixture.invalid',apiKey:'fixture'}});
  await post('/api/prefs',{quietRadio:false,autoDj:false,volume:.75,ttsVolume:1});
  globalThis.fetch=async(url,init)=>{
   if(String(url).includes('m1.music.126.net/fixture.wav'))return new Response(wave(),{headers:{'content-type':'audio/wav'}});
   if(String(url).startsWith('https://speech-fixture.invalid')){requests++;if(failNext){failNext=false;return new Response('',{status:503})}return new Response(wave(),{headers:{'content-type':'audio/wav'}})}
   return nativeFetch(url,init);
  };
  await wait("document.body.dataset.connected==='true'");
  await js("window.__speechQA={played:[],ended:0};const a=document.getElementById('tts-audio');a.addEventListener('playing',()=>window.__speechQA.played.push(a.dataset.traceId));a.addEventListener('ended',()=>window.__speechQA.ended++);");
  const before=await js('window.__speechQA.ended');
  for(let i=0;i<28;i++){
   const audioUrl=createSpeechStream('连续短播报校验 '+i);check('第'+(i+1)+'条语音创建成功',!!audioUrl);
   streamHub.broadcast('chat_speech',{id:'bulk-'+i,traceId:'bulk-'+i,audioUrl});
   await wait('window.__speechQA.ended>='+JSON.stringify(before+i+1));
  }
  check('连续28段在真实播放器全部出声且有结束事件',await js("Array.from({length:28},(_,i)=>'bulk-'+i).every(id=>window.__speechQA.played.includes(id))"));
  await settleSpeechStreams();check('已完成语音不占并发槽或音频内存',streamStats().active===0&&streamStats().buffered===0);
  failNext=true;const count=requests,prior=await js('window.__speechQA.ended');
  const url=createSpeechStream('瞬时失败恢复');streamHub.broadcast('dj_speech',{id:'retry',traceId:'retry',audioUrl:url});
  await wait('window.__speechQA.ended>'+prior);check('服务503恢复后同一条语音真实播放',requests===count+2&&await js("window.__speechQA.played.includes('retry')"));
  await js("(async()=>{const {StreamingAudioSource}=await import('/streaming-audio.js');const original=StreamingAudioSource.prototype.open;window.__speechQA.opens=[];StreamingAudioSource.prototype.open=async function(url,options){window.__speechQA.opens.push(!!options?.native);if(!options?.native)throw Error('injected decode failure');return original.call(this,url,options)};window.__restoreSpeechSource=()=>StreamingAudioSource.prototype.open=original;})()");
  const priorFallback=await js('window.__speechQA.ended'),beforeFallback=requests;
  const fallback=createSpeechStream('解码失败恢复');streamHub.broadcast('chat_speech',{id:'fallback',traceId:'fallback',audioUrl:fallback});
  await wait('window.__speechQA.ended>'+priorFallback);
  check('解码失败自动走原生播放，不丢播也不二次合成',requests===beforeFallback+1&&await js("JSON.stringify(window.__speechQA.opens)==='[false,true]'&&window.__speechQA.played.includes('fallback')"));
  await js('window.__restoreSpeechSource();void 0');
  for(const direct of [false,true]){
   const previous=await js('window.__speechQA.ended');
   const track={id:'ncm:8457124',title:'Speech recovery '+direct,artist:'Fixture',source:'ncm',url:'/api/music/stream/ncm/8457124',introSay:'已有文字但预生成失败的介绍 '+direct,introAudioUrl:null,introAnnounced:false};
   // A valid prewritten introduction isolates publication from unrelated LLM work.
   const {radioIntroKey,RADIO_INTRO_VERSION}=await mod('radio-intro.js');track.introKey=radioIntroKey(track);track.introVersion=RADIO_INTRO_VERSION;state.setQueue([track]);
   if(direct)await playNextInQueue();else announceUpcomingTrackIntro();
   await wait('window.__speechQA.ended>'+previous);check((direct?'直接切歌':'尾奏')+'预生成失败后，文本与补播都到达真实前端',await js('document.getElementById("chat-log").textContent.includes('+JSON.stringify(track.introSay)+')'));
  }
  await wait("Math.abs(document.getElementById('music-audio').volume-.75)<.04");
  check('播放结束恢复正常音乐音量',await js("Math.abs(document.getElementById('music-audio').volume-.75)<.04"));
  fs.writeFileSync(out,JSON.stringify({ok:true,checks,requests,stats:streamStats(),played:await js('window.__speechQA.played')},null,2));console.log('DESKTOP_SPEECH_RECOVERY_OK '+out);
 }catch(error){fs.writeFileSync(out,JSON.stringify({ok:false,checks,error:error.stack},null,2));throw error}
 finally{ncmClient.request=originalNcm;globalThis.fetch=nativeFetch;await js('window.__restoreSpeechSource?.();void 0').catch(()=>{})}
};
