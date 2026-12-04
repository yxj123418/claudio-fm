const path=require('node:path');
const {pathToFileURL}=require('node:url');
exports.testArtistCuration=async function({post,check,wait,js,capture}) {
 const {app}=require('electron');
 const load=name=>import(pathToFileURL(path.join(app.getAppPath(),'server',name+'.js')).href);
 const {state}=await load('state'),{config}=await load('config'),{ncmClient}=await load('ncm-service'),{activateTrack}=await load('router');
 const original={request:ncmClient.request,fetch:globalThis.fetch,provider:config.music.provider,cookie:config.ncm.cookie,track:state.getNowPlaying(),queue:state.getQueue(),quiet:state.getPrefs().quietRadio};
 const calls=[];
 try {
  config.music.provider='netease';config.ncm.cookie='qa-fixture-only';state.updatePrefs({quietRadio:true});
  ncmClient.request=async(name,params)=>{calls.push({name,keywords:params?.keywords});if(['cloudsearch','search'].includes(name))return {result:{songs:[{id:910101,name:'夜色翻唱',ar:[{name:'周杰伦翻唱'}]},{id:910102,name:'无关歌曲',ar:[{name:'其他歌手'}]},...['测试夜曲','测试晴天','测试星晴','测试屋顶','测试稻香','测试花海'].map((title,i)=>({id:910103+i,name:title,ar:[{name:'周杰伦'}],dt:90000}))]}};if(name==='song_url_v1')return {data:[{url:'https://m1.music.126.net/claudio-artist-qa.wav',code:200}]};return {}};
  globalThis.fetch=(url,options)=>original.fetch(String(url).startsWith('https://m1.music.126.net/claudio-artist-qa.wav')?process.env.CLAUDIO_TEST_SERVICES+'/music-fixture.wav':url,options);
  const reply=await post('/api/chat',{message:'换周杰伦的歌单吧 你觉得哪几首配得上今晚的夜？'});
  check('截图原句经HTTP聊天入口触发真实音乐适配器',reply.musicSearch?.artist==='周杰伦'&&reply.musicSearch.scene==='夜晚'&&reply.musicSearch.found&&calls.some(c=>c.name==='cloudsearch'));
  check('搜索关键词只包含歌手与场景、不把口语当歌名',calls.filter(c=>c.keywords).every(c=>c.keywords.includes('周杰伦')&&!c.keywords.includes('你觉得')));
  check('过滤其他歌手与翻唱，当前歌曲和多首队列均遵守歌手要求',reply.nowPlaying.artist==='周杰伦'&&reply.queue.length===2&&reply.queue.every(t=>t.artist==='周杰伦'));
  await wait("document.getElementById('track-title').textContent==='测试夜曲'&&!document.getElementById('music-audio').paused&&document.getElementById('music-audio').currentTime>.1");
  check('桌面播放器真实播放已确认音轨，而非仅聊天报曲名',await js("document.getElementById('music-audio').currentSrc.includes('/api/music/stream/ncm/')"));
  await capture('artist-search-playback.png');
  const first=new Set([reply.nowPlaying,...reply.queue].map(t=>t.id));
  const second=await post('/api/chat',{message:'再换周杰伦的歌单吧'});
  check('再次请求歌单避开当前、已播与待播曲目',[second.nowPlaying,...second.queue].every(t=>!first.has(t.id)));
 }finally {
  state.setQueue(original.queue);
  if(original.track){await activateTrack(original.track);await wait('document.getElementById("track-title").textContent==='+JSON.stringify(original.track.title));}
  ncmClient.request=original.request;globalThis.fetch=original.fetch;config.music.provider=original.provider;config.ncm.cookie=original.cookie;state.updatePrefs({quietRadio:original.quiet});
 }
};
