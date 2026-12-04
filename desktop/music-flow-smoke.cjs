const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');const {pathToFileURL}=require('node:url');
const delay=ms=>new Promise(r=>setTimeout(r,ms));
exports.runSmoke=async({app,mainWindow,origin,token})=>{
 const checks=[],out=process.env.CLAUDIO_DESKTOP_REPORT,js=code=>mainWindow.webContents.executeJavaScript(code,true);
 const check=(name,value)=>{assert.ok(value,name);checks.push(name)};
 const wait=async code=>{for(let i=0;i<160;i++){if(await js(code))return;await delay(100)}throw Error('timeout: '+code)};
 const post=async(route,body)=>{const res=await fetch(origin+route,{method:'POST',headers:{'X-Claudio-Token':token,'Content-Type':'application/json'},body:JSON.stringify(body)});assert.equal(res.status,200);return res.json()};
 const mod=file=>import(pathToFileURL(path.join(app.getAppPath(),'server',file)).href);
 const {ncmClient}=await mod('ncm-service.js'),{state}=await mod('state.js'),{activateTrack}=await mod('router.js');
 const original=ncmClient.request,nativeFetch=globalThis.fetch,searches=[];let mode='ok';
 const catalog=Array.from({length:8},(_,i)=>({id:915001+i,name:'Flow Track '+i,ar:[{name:'Flow Artist '+i}],dt:90000}));
 try{
  ncmClient.request=async(name,payload={})=>{
   if(['cloudsearch','search'].includes(name)){searches.push({name,keyword:payload.keywords,type:payload.type});if(mode==='offline')throw Object.assign(new Error('fixture unavailable'),{code:'unavailable'});if(payload.type===1000)return {result:{playlists:[{id:7001,name:'激情 摇滚'}]}};return {result:{songs:catalog}};}
   if(name==='playlist_detail')return {playlist:{tracks:catalog}};
   if(name==='song_url_v1')return {data:[{url:'https://m1.music.126.net/flow-qa.wav',code:200}]};return {};
  };
  globalThis.fetch=(url,init)=>String(url).includes('m1.music.126.net/flow-qa.wav')?nativeFetch(process.env.CLAUDIO_TEST_SERVICES+'/music-fixture.wav',init):nativeFetch(url,init);
  await post('/api/config',{deepseek:{channel:'custom',apiBase:process.env.CLAUDIO_TEST_SERVICES+'/v1',model:'fixture',apiKey:'fixture'}});
  await post('/api/prefs',{quietRadio:true,autoDj:false,playbackPaused:false});
  await activateTrack({id:'ncm:915000',title:'Before Style Change',artist:'Old Flow Artist',style:'民谣',source:'ncm',url:'/api/music/stream/ncm/915000',durationSec:90});
  await wait("!!document.getElementById('chat-form')");await wait("document.getElementById('track-title').textContent.includes('Before Style Change')");
  await js("window.__flowQa={events:[],playing:[]};const old=console.info;console.info=(...args)=>{if(String(args[0]).startsWith('[WS] received'))window.__flowQa.events.push(args[0]);old(...args)};document.getElementById('music-audio').addEventListener('playing',()=>window.__flowQa.playing.push(document.getElementById('music-audio').src));document.getElementById('chat-input').value='我人格变了 我想听激情一点的';document.getElementById('chat-form').requestSubmit()");
  await wait("document.getElementById('track-title').textContent.includes('Flow Track')");await wait("window.__flowQa.playing.some(src=>src.includes('/ncm/915001'))");await wait("!document.querySelector('#chat-form [type=submit]').disabled");
  const good=await js("({...window.__flowQa,title:document.getElementById('track-title').textContent,paused:document.getElementById('music-audio').paused})");
  check('统一ReAct原生工具实际执行网易云检索',searches.some(q=>q.keyword==='QA selection'));
  check('前端实际收到queue_replace和play_now',good.events.some(e=>e.includes('queue_replace'))&&good.events.some(e=>e.includes('play_now')));
  check('真实Audio元素切到新曲且触发playing',!good.paused&&good.playing.some(src=>src.includes('/ncm/915001')));
  check('旧队列被替换且有后续曲目',state.getQueue().length>0&&state.getQueue().every(t=>t.id!=='ncm:915000'));
  mode='offline';const before=state.getNowPlaying().id;
  await js("document.getElementById('chat-input').value='我想听激情一点的';document.getElementById('chat-form').requestSubmit()");
  await wait("!document.querySelector('#chat-form [type=submit]').disabled");await wait("document.getElementById('chat-log').textContent.includes('连接失败')");
  check('断网有明确最终错误文本且原音乐保持',state.getNowPlaying().id===before);
  fs.writeFileSync(out,JSON.stringify({ok:true,checks,searches,renderer:good},null,2));console.log('DESKTOP_MUSIC_FLOW_OK '+out);
 }catch(error){fs.writeFileSync(out,JSON.stringify({ok:false,checks,searches,error:error.stack},null,2));throw error}
 finally{ncmClient.request=original;globalThis.fetch=nativeFetch}
};
