import {createQueueRefill} from './queue-refill.js';
import {receivePlayerEvent} from './player-events.js';
import {createQueuePanel} from './queue-panel.js';
import {SpeechPlayback} from './speech-playback.js';
import {SpeechQueue} from './speech-queue.js';
import {clientTimeContext} from './client-time.js';
import {createVolumeController,volumeActionForEvent} from './volume-controls.js';
import {TtsOutput} from './tts-output.js';
import {EdgeHud} from './edge-hud.js';
import {AlbumPlayer} from './album-player.js';
import {LibrarySettings} from './library-controller.js';
import {ListeningSession} from './listening-feedback.js';
import {setupVoiceInput} from './voice-input.js';
import {SettingsView} from './settings-controller.js';
import {PlaybackState,trackKey} from './playback-state.js';
import {renderOnboardingPlaylist} from './onboarding-card.js';
import {retryMusicPlayback,describeMusicFailure,isAutoplayBlocked} from './music-playback.js';
import {LyricsView} from './lyrics.js';
import {MusicVisualizer} from './audio-visualizer.js';
const PLAY_SVG = '<svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>';
const PAUSE_SVG = '<svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor"><path d="M6 5h4v14H6zm8 0h4v14h-4z"/></svg>';

// === 双通道音源彻底解耦 ===
// 1. 音乐播放器专用通道（只播歌曲，绑定进度条、切歌与音量滑块）
const musicAudio = document.getElementById('music-audio');
// 2. 后台预缓冲通道（提前 10 秒静默加载下一首音频，实现无缝接歌）
const preloadAudio = new Audio();
preloadAudio.preload = 'auto';
let prefetchedNextTrack = null;
let nextRequest = null;
const playbackState = new PlaybackState();
// 3. 隐形 TTS 播报通道（不显示控件、不占用音乐播放器、按需播放并自动压低背景音乐）
const ttsAudio = new Audio();
ttsAudio.preload = 'auto';ttsAudio.id='tts-audio';ttsAudio.hidden=true;document.body.appendChild(ttsAudio);

let masterVolume = 0.75;
let speechVolume = 1;
let quietRadio = false;
let playbackPaused = false;
const listening = new ListeningSession();
let isTtsSpeaking = false;
let switchAfterTtsPending = false;
let announcedForTrackId = null;
let audioUnlocked = false;
musicAudio.volume = masterVolume;
ttsAudio.volume = masterVolume;
const lyricsView=new LyricsView(musicAudio,document.getElementById('lyrics'));
const visualizer=new MusicVisualizer(musicAudio,document.getElementById('music-terrain'),document.getElementById('spectrum-state'));
const ttsOutput=new TtsOutput(ttsAudio,{
  unlockContext:async()=>{await visualizer.unlock();return visualizer.context},
  onStateChange:()=>updateTtsVolumeUi(speechVolume),
});
ttsOutput.setVolume(masterVolume,speechVolume);
const speechPlayback=new SpeechPlayback(ttsAudio,{
  unlock:()=>ttsOutput.unlock(),
  onBlocked:()=>feedback('点击任意位置继续语音播报',true),
});
const albumPlayer=new AlbumPlayer(musicAudio,visualizer);
const librarySettings=new LibrarySettings();
const hud=new EdgeHud({audio:musicAudio,ttsAudio,visualizer,openSettings:()=>settingsView.load()});
lyricsView.load(null);

// 首次点击或输入时静默解锁浏览器音频自动播放权限，确保后续电台 TTS 必出声
function unlockAudioPlayback() {
  audioUnlocked = true;
  ttsOutput.unlock().then(()=>speechPlayback.resume()).catch(()=>{});
}
window.addEventListener('pointerdown', unlockAudioPlayback);
window.addEventListener('keydown', unlockAudioPlayback);

let volumeAnimation=0;
function smoothVolumeTo(targetVol, durationMs = 350) {
  cancelAnimationFrame(volumeAnimation);
  const startVol = musicAudio.volume;
  const startTime = performance.now();
  const step = (now) => {
    const p = Math.min(1, (now - startTime) / durationMs);
    musicAudio.volume = Math.max(0, Math.min(1, startVol + (targetVol - startVol) * p));
    if (p < 1) volumeAnimation=requestAnimationFrame(step);
  };
  volumeAnimation=requestAnimationFrame(step);
}

function applyMusicVolume() {
  // 电台 Ducking：DJ 说话时把背景音乐轻柔压低到 22% 同时播放，说完平滑恢复
  const target = isTtsSpeaking && speechVolume>0 ? masterVolume * 0.22 : masterVolume;
  ttsOutput.setVolume(masterVolume,speechVolume);
  if(masterVolume===0||document.hidden){cancelAnimationFrame(volumeAnimation);musicAudio.volume=target;}else smoothVolumeTo(target, 320);
}

function updateVolumeUi(value) {
  const percent=Math.round(value*100),muted=value===0;
  for(const id of ['vol-slider','quick-volume-slider']) {
    const slider=document.getElementById(id);slider.value=String(value);slider.style.setProperty('--volume',percent+'%');slider.setAttribute('aria-valuetext',muted?'已静音':percent+'%');
  }
  document.getElementById('val-vol').textContent=percent+'%';
  document.getElementById('quick-volume-value').textContent=muted?'静音':percent+'%';
  document.getElementById('metric-volume').textContent=muted?'已静音':percent+'%';
  document.getElementById('ring-volume').style.strokeDashoffset=String(100.53*(1-value));
  const entry=document.getElementById('open-volume');entry.dataset.muted=String(muted);entry.querySelector('.volume-muted-mark').toggleAttribute('hidden',!muted);
  const mute=document.getElementById('volume-mute');mute.setAttribute('aria-pressed',String(muted));mute.textContent=muted?'取消静音':'静音';
}
const outputVolume=createVolumeController({initial:masterVolume,onChange:value=>{masterVolume=value;updateVolumeUi(value);applyMusicVolume()},onSave:value=>{
  clearTimeout(window.volumeSaveTimer);window.volumeSaveTimer=setTimeout(()=>savePrefs({volume:value}),250);
}});
updateVolumeUi(masterVolume);
function updateTtsVolumeUi(value) {
  const percent=Math.round(value*100),slider=document.getElementById('tts-volume-slider');
  slider.value=String(value);slider.setAttribute('aria-valuetext',value===0?'播报静音':percent+'%');
  document.getElementById('tts-volume-value').textContent=value===0?'静音':percent+'%';
  document.getElementById('tts-volume-reset').disabled=value===1;
  document.getElementById('tts-volume-hint').textContent=ttsOutput.state==='unavailable'&&value>1
    ?'当前音频增益不可用，暂按原音量播放；点击滑块可重试。'
    :'100% 为原音量；小音色可调至 150%–200%。总静音仍同时关闭音乐和播报。';
}
const ttsVolume=createVolumeController({initial:speechVolume,max:3,onChange:value=>{
  speechVolume=value;updateTtsVolumeUi(value);applyMusicVolume();
},onSave:value=>{
  clearTimeout(window.ttsVolumeSaveTimer);window.ttsVolumeSaveTimer=setTimeout(()=>savePrefs({ttsVolume:value}),250);
}});
updateTtsVolumeUi(speechVolume);
document.getElementById('tts-volume-slider').addEventListener('input',event=>{
  ttsVolume.set(Number(event.target.value));ttsOutput.unlock().catch(()=>{});
});
document.getElementById('tts-volume-reset').addEventListener('click',()=>ttsVolume.set(1));
function performVolumeAction(action) {
  if(action==='volume-up')outputVolume.adjust(.05);
  else if(action==='volume-down')outputVolume.adjust(-.05);
  else if(action==='volume-mute')outputVolume.toggleMute();
}
let globalVolumeBindings=[];
window.addEventListener('keydown',event=>{
  const action=volumeActionForEvent(event);if(!action||event.defaultPrevented||globalVolumeBindings.some(binding=>binding.action===action&&binding.registered))return;
  event.preventDefault();if(!(action==='volume-mute'&&event.repeat))performVolumeAction(action);
});
window.claudioDesktop?.volumeShortcutStatus?.().then(bindings=>{
  globalVolumeBindings=bindings||[];
  document.getElementById('volume-shortcut-status').textContent=globalVolumeBindings.length&&globalVolumeBindings.every(binding=>binding.registered)?'全局快捷键已启用，隐藏到托盘后也可使用。':'部分全局快捷键被其他程序占用；可在此窗口使用，或点击音量按钮。';
}).catch(()=>{});
if(!window.claudioDesktop)document.getElementById('volume-shortcut-status').textContent='网页获得焦点时可使用快捷键。';
for(const id of ['vol-slider','quick-volume-slider'])document.getElementById(id).addEventListener('input',event=>outputVolume.set(Number(event.target.value)));
for(const [id,action]of [['volume-up','volume-up'],['volume-down','volume-down'],['volume-mute','volume-mute']])document.getElementById(id).addEventListener('click',()=>performVolumeAction(action));
document.getElementById('open-volume').addEventListener('wheel',event=>{
  if(!event.deltaY||Math.abs(event.deltaX)>Math.abs(event.deltaY))return;
  event.preventDefault();performVolumeAction(event.deltaY<0?'volume-up':'volume-down');
},{passive:false});

async function reportListening(type) {
  listening.sample(performance.now(), !musicAudio.paused && !musicAudio.seeking);
  const event = listening.event(type, currentTrack, playbackState.revision, musicAudio.duration);
  if (event) await fetch('/api/listening-event', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(event)}).catch(() => {});
}
function savePrefs(prefs) {
  return fetch('/api/prefs', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(prefs)}).catch(() => {});
}
function stopSpeech() {
  speechQueue.clear();
  speechPlayback.stop();
  switchAfterTtsPending = false;
  ttsAudio.pause();
  isTtsSpeaking = false;
  applyMusicVolume();
}
function applyPrefs(prefs) {
  if (!prefs) return;
  if (typeof prefs.quietRadio === 'boolean') {
    quietRadio = prefs.quietRadio;
    const quietButton = document.querySelector('[data-prompt="安静听歌"]');
    if (quietButton) {quietButton.setAttribute('aria-pressed', String(quietRadio)); quietButton.textContent = quietRadio ? '恢复播报' : '安静听歌';}
    if (quietRadio) stopSpeech();
  }
  if (typeof prefs.playbackPaused === 'boolean') playbackPaused = prefs.playbackPaused;
  if (Number.isFinite(prefs.volume)) outputVolume.sync(prefs.volume);
  if (Number.isFinite(prefs.ttsVolume)) ttsVolume.sync(prefs.ttsVolume);
}
const appliedControls = new Set();
function applyPlayerControl(action) {
  if (!action || appliedControls.has(action.id)) return;
  appliedControls.add(action.id);
  if (appliedControls.size > 100) appliedControls.delete(appliedControls.values().next().value);
  if (action.type === 'pause') { playbackPaused = true; stopSpeech(); musicAudio.pause(); }
  if (action.type === 'resume' && musicAudio.getAttribute('src')) { playbackPaused = false; musicAudio.play().catch(() => feedback('点击播放继续收听', true)); }
  if (['volume','volume_up','volume_down'].includes(action.type)) applyPrefs({volume: action.payload.level});
  // The server already committed next/like/dislike; do not call /api/next twice.
  if (action.type === 'quiet') applyPrefs({quietRadio: action.payload.enabled});
}
async function switchToNextNow(reason = 'manual') {
  switchAfterTtsPending = false;
  if(nextRequest)return nextRequest;
  nextRequest=(async()=>{
    try {
      if (reason === 'manual') await reportListening('track_skipped_early');
      const response=await fetch('/api/next',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({expectedTrackId:currentTrack?.id,expectedPlaybackRevision:playbackState.revision})});
      if(!response.ok)throw new Error('next failed');
      const d=await response.json();
      renderNowPlaying(d.nowPlaying,d.queue,d.playbackRevision,d);
    } catch { trackStatus.textContent='切歌失败 · 请重试'; }
    finally { nextRequest=null; }
  })();
  return nextRequest;
}

async function playTtsOnDemand(audioUrl, { switchAfterFinish = false, pendingTrack = null, fromQueue=false,traceId=null,queueId=null } = {}) {
  if (!audioUrl) return;
  if(!fromQueue)speechQueue.clear();
  speechTrace=traceId;audioReceived=false;
  if (pendingTrack && pendingTrack.url) {
    prefetchedNextTrack = pendingTrack;
    preloadAudio.src = pendingTrack.url;
    preloadAudio.load();
  }
  switchAfterTtsPending = Boolean(switchAfterFinish);
  ttsAudio.dataset.traceId=traceId||'';
  fetch('/api/storage/lease',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({tts:audioUrl})}).catch(()=>{});
  const finish=error=>{
    isTtsSpeaking=false;applyMusicVolume();
    if(error){feedback('语音暂时无法播放，可点击消息旁的重播按钮重试',true);reportAudio('error')}
    if(switchAfterTtsPending){switchAfterTtsPending=false;switchToNextNow().then(()=>applyMusicVolume())}
    speechQueue.finish(queueId);
  };
  return speechPlayback.play(audioUrl,{onEnded:()=>finish(),onError:finish});
}

setInterval(()=>{if(!ttsAudio.paused&&ttsAudio.getAttribute('src'))fetch('/api/storage/lease',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({tts:ttsAudio.getAttribute('src')})}).catch(()=>{})},20000);

const chatLog = document.getElementById('chat-log');
const chatForm = document.getElementById('chat-form');
const chatInput = document.getElementById('chat-input');
const trackTitle = document.getElementById('track-title');
const trackStatus = document.getElementById('track-status');
const queueCount = document.getElementById('queue-count');
const queueDrawer = document.getElementById('queue-drawer');
const progressFill = document.getElementById('progress-fill');
const timeCur = document.getElementById('time-cur');
const timeDur = document.getElementById('time-dur');
const wsBadge = document.getElementById('ws-badge');
const footerStatus = document.getElementById('footer-status');

const candidatePreload=new Audio();candidatePreload.preload='auto';
let prefetchedTrackId = null;
let currentTrack = null;


function fmtSec(sec) {
  if (!Number.isFinite(sec) || sec < 0) return '0:00';
  return `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;
}

function escapeHtml(str) {
  return String(str || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

let queuedTrackCount=0;
let queueHead=null;
const queueRefill=createQueueRefill({request:async()=>{const res=await fetch('/api/radio/next-batch',{method:'POST'});if(!res.ok)throw new Error('续播服务暂不可用');return res.json();},apply:data=>renderQueue(data.queue,data),onError:error=>feedback(error.message,true)});
function checkLowQueue(){return queueRefill.check({trackId:currentTrack?.id,queueRevision:queuePanel.revision,remaining:queuedTrackCount,blocked:queuePanel.refillBlocked,paused:playbackPaused});}
const queuePanel=createQueuePanel({onUpdate:(queue)=>{
  queuedTrackCount=queue.length;hud.queue(queue.length);queueMicrotask(()=>void checkLowQueue());
  const head=queue[0]?.id||null;
  if(head!==queueHead){queueHead=head;prefetchedTrackId=null;prefetchedNextTrack=null;announcedForTrackId=null;preloadAudio.removeAttribute('src');preloadAudio.load();}
}});
function renderQueue(queue=[],meta={}){return queuePanel.render(queue,meta);}

const musicStart=document.getElementById('music-start');
musicStart.addEventListener('click',()=>{
  visualizer.unlock().catch(()=>{});
  retryMusicPlayback(musicAudio).catch(error=>{if(!isAutoplayBlocked(error))trackStatus.textContent='未能开始播放，请重试';});
});
function renderNowPlaying(track, queue = [], revision=track?.playbackRevision??0, queueMeta={}) {
  if(track?.id?.startsWith('ncm:'))track={...track,url:'/api/music/stream/ncm/'+track.id.slice(4)};
  const result=playbackState.accept(track,revision);
  if(!result.accepted)return;
  renderQueue(queue,queueMeta);currentTrack=playbackState.track;queueMicrotask(()=>void checkLowQueue());
  renderLikeButton(track);
  if(!result.changed)return;
  musicStart.hidden=true;
  prefetchedTrackId=null;prefetchedNextTrack=null;announcedForTrackId=null;
  preloadAudio.removeAttribute('src');preloadAudio.load();
  musicAudio.pause();
  listening.reset(performance.now());
  timeCur.textContent='0:00';progressFill.style.width='0%';document.getElementById('seek').value=0;
  trackTitle.textContent=track?track.title:'等待点歌';
  document.getElementById('track-artist').textContent=track?.artist||'和 Claudio 聊聊此刻心情';hud.track(track);
  document.getElementById('track-source').textContent=track?({ncm:'网易云音乐'}[track.source]||track.source):'私人音乐电台';
  trackStatus.textContent=track?.url?'正在加载音频':'等待播放 · 暂无可播放曲目';
  timeDur.textContent=fmtSec(track?.durationSec||0);
  lyricsView.load(track);
  window.claudioDesktop?.nowPlaying(track?track.title+' — '+track.artist:'等待点歌');
  if(!track?.url){musicAudio.removeAttribute('src');musicAudio.load();return}
  musicAudio.src=track.url;applyMusicVolume();
  const key=trackKey(track);
  visualizer.unlock().then(()=>{if (!playbackPaused && trackKey(currentTrack)===key) return musicAudio.play();}).catch(error=>{if(trackKey(currentTrack)!==key)return;if(isAutoplayBlocked(error)){musicStart.hidden=false;trackStatus.textContent='音乐已就绪 · 点击开始播放';}else if(!musicAudio.error)trackStatus.textContent='已就绪 · 点击播放开始收听';});
}

musicAudio.addEventListener('error', async () => {
  const src=musicAudio.getAttribute('src');
  if(!src)return;
  const key=trackKey(currentTrack);
  trackStatus.textContent='音频加载失败，正在检查原因…';
  const message=await describeMusicFailure(src);
  if(trackKey(currentTrack)===key&&musicAudio.getAttribute('src')===src&&musicAudio.error)trackStatus.textContent=message;
});
musicAudio.addEventListener('playing', () => {
  musicStart.hidden=true;
  listening.sample(performance.now(), true);
  if (currentTrack) trackStatus.textContent = `播放中 · ${{ ncm: '网易云音乐' }[currentTrack.source] || '在线音轨'}`;
});

musicAudio.addEventListener('play', () => {
  document.getElementById('btn-play').innerHTML = PAUSE_SVG;
});
musicAudio.addEventListener('pause', () => {
  listening.sample(performance.now(), false);
  document.getElementById('btn-play').innerHTML = PLAY_SVG;
  if(currentTrack&&!musicAudio.error)trackStatus.textContent='已暂停';
});
async function triggerPrefetchNext() {
  if (!currentTrack || currentTrack.id === prefetchedTrackId) return;
  prefetchedTrackId = currentTrack.id;
  try {
    const key=trackKey(currentTrack),queueEpoch=queuePanel.epoch;
    if(queuedTrackCount<=1)void checkLowQueue();
    if(key!==trackKey(currentTrack))return;
    const res = await fetch('/api/next?peek=1');
    const data = await res.json();
    if(key!==trackKey(currentTrack))return;
    if(Number.isInteger(data.queueRevision)&&data.queueRevision<queuePanel.revision)return;
    if(!Number.isInteger(data.queueRevision)&&queueEpoch!==queuePanel.epoch)return;
    if (data.queue) renderQueue(data.queue,data);
    if (data.nextTrack && data.nextTrack.url) {
      prefetchedNextTrack = data.nextTrack;
      preloadAudio.src = data.nextTrack.url;
      preloadAudio.load();
      if(!musicAudio.paused&&!musicAudio.error)trackStatus.textContent = '播放中 · 下一首已就绪';
    }
  } catch {
    prefetchedTrackId = null;
  }
}

musicAudio.addEventListener('timeupdate', () => {
  void checkLowQueue();
  listening.sample(performance.now(), !musicAudio.paused && !musicAudio.seeking);
  timeCur.textContent = fmtSec(musicAudio.currentTime);
  if (musicAudio.duration > 0) {
    timeDur.textContent = fmtSec(musicAudio.duration);
    progressFill.style.width = `${(musicAudio.currentTime / musicAudio.duration) * 100}%`;
    document.getElementById('seek').value=Math.round(musicAudio.currentTime/musicAudio.duration*1000);
    const rem = musicAudio.duration - musicAudio.currentTime;
    const prefetchAt = Math.min(15, Math.max(11, musicAudio.duration * 0.45));
    const talkoverAt = Math.min(9, Math.max(6, musicAudio.duration * 0.3));

    // 第 1 步：提前预排并静默缓冲下一首歌
    if (rem <= prefetchAt && rem > 0 && currentTrack?.id !== prefetchedTrackId) {
      triggerPrefetchNext();
    }
    // 第 2 步：尾奏提前开麦播报下一首串场 TTS（与当前音乐同时播放，不强行裁切当前歌曲）
    if (
      !quietRadio && rem <= talkoverAt &&
      rem > 0 &&
      prefetchedNextTrack &&
      currentTrack?.id !== announcedForTrackId &&
      !isTtsSpeaking
    ) {
      announcedForTrackId = currentTrack?.id || 'announced';
      fetch('/api/announce-next', { method: 'POST' }).catch(() => {});
    }
  }
});

musicAudio.addEventListener('ended', async () => {
  // 当前音乐自然播完瞬间零停顿切入下一首（不中断正在叠播的 TTS）
  announcedForTrackId = null;
  const finished=trackKey(currentTrack);
  await reportListening('track_completed');
  if(finished===trackKey(currentTrack))await switchToNextNow('ended');
});

document.getElementById('seek').addEventListener('input',(event)=>{if(Number.isFinite(musicAudio.duration))musicAudio.currentTime=Number(event.target.value)/1000*musicAudio.duration});

document.getElementById('btn-play').addEventListener('click', () => {
  if (!musicAudio.getAttribute('src')) { sendChat('播放轻音乐');return; }
  playbackPaused = !musicAudio.paused;
  savePrefs({playbackPaused});
  if (playbackPaused) stopSpeech();
  if (musicAudio.paused) { visualizer.unlock().then(()=>retryMusicPlayback(musicAudio)).catch(()=>{if(!musicAudio.error)trackStatus.textContent='未能开始播放，请点击播放重试'}); }
  else musicAudio.pause();
});
document.getElementById('btn-next').addEventListener('click', () => switchToNextNow());


function renderLikeButton(track) {
  const button = document.getElementById('btn-like');
  button.disabled = !track?.id;
  button.setAttribute('aria-pressed', String(Boolean(track?.liked)));
  button.textContent = track?.liked ? '已收藏' : '收藏';
}
document.getElementById('btn-like').addEventListener('click', async () => {
  if (!currentTrack?.id) return;
  const button = document.getElementById('btn-like');
  if (button.getAttribute('aria-pressed') === 'true') { feedback('这首歌已在长期记忆中'); return; }
  const trackId = currentTrack.id;
  button.disabled = true;
  try {
    const response = await fetch('/api/track/like', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({trackId, playbackRevision: playbackState.revision})});
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || '收藏失败，请重试');
    if (currentTrack?.id === trackId) { currentTrack.liked = true; renderLikeButton(data.nowPlaying); }
    feedback('已收藏，Claudio 会记住你的喜好');
  } catch (error) { feedback(error.message, true); }
  finally { button.disabled = !currentTrack?.id; }
});

function feedback(message,error=false){const el=document.getElementById('chat-feedback');el.textContent=message||'';el.dataset.error=String(error)}
setupVoiceInput({button:document.getElementById('btn-mic'),onText:sendChat,status:feedback});
const heardSpeech=new Set();
let speechTrace=null,audioReceived=false;
function reportAudio(stage){if(speechTrace)fetch('/api/perf/audio',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({traceId:speechTrace,stage})}).catch(()=>{})}
// Warm the next speech segments while the current one plays. The server hands out
// short-lived stream ids, so an early request also starts synthesis on the server; a
// failed warm is silent because playback itself surfaces a real error.
const warmSpeech=(payload)=>{
  if(!payload?.audioUrl)return;
  try{
    if(/^\/api\/tts\/stream\?/.test(payload.audioUrl))fetch(payload.audioUrl,{method:'GET',cache:'force-cache'}).then(r=>{if(r.body)r.body.cancel().catch(()=>{})}).catch(()=>{});
  }catch{}
};
const speechQueue=new SpeechQueue(payload=>playTtsOnDemand(payload.audioUrl,{switchAfterFinish:payload.segue==='switch_after_tts',pendingTrack:payload.pendingTrack||null,fromQueue:true,traceId:payload.traceId,queueId:payload.id}),{prefetch:2,warm:warmSpeech});
ttsAudio.addEventListener('loadeddata',()=>{if(!audioReceived){audioReceived=true;reportAudio('received')}});
ttsAudio.addEventListener('playing',()=>{isTtsSpeaking=true;applyMusicVolume();reportAudio('playing')});
function dispatchSpeech(payload){if(quietRadio||!payload?.audioUrl)return;const key=payload.id||payload.audioUrl;if(heardSpeech.has(key))return;heardSpeech.add(key);if(heardSpeech.size>200)heardSpeech.delete(heardSpeech.values().next().value);speechQueue.push(payload)}

const renderedMessages=new Set();
let historyRevision=0;
let deletingMessages=false;
function applyChatDeletion(result) {
  if((Number(result.historyRevision)||0)<historyRevision)return;
  historyRevision=Number(result.historyRevision)||0;
  for(const element of chatLog.querySelectorAll('.message')){
    if(result.all||element.dataset.messageId===result.id){renderedMessages.delete(element.dataset.messageId);element.remove()}
  }
}
async function deleteChat(id=null) {
  if(deletingMessages)return;
  if(chatBusy){feedback('请等本次回复完成后再删除对话。');return}
  const all=id===null;
  if(!window.confirm(all?'清空全部历史对话？长期记忆、收藏和音乐偏好不会删除。':'删除这条对话？长期记忆不会删除。'))return;
  deletingMessages=true;
  const controls=[...document.querySelectorAll('#clear-chat,.message-delete')];controls.forEach(button=>button.disabled=true);
  try{
    const response=await fetch('/api/messages',{method:'DELETE',headers:{'Content-Type':'application/json'},body:JSON.stringify(all?{all:true}:{id})});
    const result=await response.json();if(!response.ok)throw new Error(result.error||'删除失败，请重试');
    applyChatDeletion(result);feedback(all?'历史对话已清空，长期记忆已保留。':'这条对话已删除，长期记忆已保留。');
  }catch(error){feedback(error.message,true)}
  finally{deletingMessages=false;controls.forEach(button=>button.disabled=false)}
}
document.getElementById('clear-chat').addEventListener('click',()=>deleteChat());
function appendReplayButton(meta,msg) {
  const current=meta.querySelector('.replay-btn');if(current)current.speechMessage=msg;
  if (msg.audioUrl && !meta.querySelector('.replay-btn')) {
    const btn = document.createElement('button');
    btn.className = 'replay-btn';
    btn.type = 'button';btn.speechMessage=msg;
    btn.title = '重播这条语音';
    btn.setAttribute('aria-label', '重播这条语音');
    btn.innerHTML = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 2v12l10-6z"/></svg>';
    // 按需通过独立隐形 TTS 通道播放，绝不干扰音乐播放器
    btn.addEventListener('click', () => {
      fetch('/api/listening-event', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({type: 'tts_replayed', messageId: msg.id})}).catch(() => {});
      speechQueue.clear();ttsAudio.pause();
      for(const [index,audioUrl] of (btn.speechMessage.audioParts||[btn.speechMessage.audioUrl]).entries())speechQueue.push({id:msg.id+':replay:'+index,audioUrl});
    });
    meta.appendChild(btn);
  }
}

function appendMessage(msg,notify=false,fromSnapshot=false) {
  if(!fromSnapshot&&(Number(msg.historyRevision)||0)<historyRevision)return;
  if(msg.id&&renderedMessages.has(msg.id)){
    const existing=[...chatLog.querySelectorAll('.message')].find(node=>node.dataset.messageId===msg.id);
    if(existing){existing.querySelector('.message-content').textContent=msg.text;appendReplayButton(existing.querySelector('.message-meta'),msg);if(msg.playlist&&!existing.querySelector('.onboarding-playlist'))existing.append(renderOnboardingPlaylist(msg.playlist));}
    return;
  }
  if(msg.id)renderedMessages.add(msg.id);
  const div = document.createElement('div');
  div.className = `message ${msg.role === 'user' ? 'user' : 'dj'}`;
  if(msg.id)div.dataset.messageId=msg.id;
  const timeStr = msg.createdAt ? new Date(msg.createdAt).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false }) : '';
  div.innerHTML = `<div class="message-content">${escapeHtml(msg.text)}</div>`;
  if(msg.playlist)div.append(renderOnboardingPlaylist(msg.playlist));
  const meta = document.createElement('div');
  meta.className = 'message-meta';
  const time = document.createElement('time');
  time.textContent = timeStr;
  if (msg.createdAt) time.dateTime = msg.createdAt;
  meta.appendChild(time);
  appendReplayButton(meta,msg);
  if(msg.id){
    const remove=document.createElement('button');remove.type='button';remove.className='message-delete';remove.title='删除这条对话';remove.setAttribute('aria-label','删除这条对话');
    remove.innerHTML='<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7M14 10v7"/></svg>';
    remove.addEventListener('click',()=>deleteChat(msg.id));meta.appendChild(remove);
  }
  div.prepend(meta);
  chatLog.appendChild(div);
  hud.message(msg,notify);
  chatLog.scrollTop = chatLog.scrollHeight;
}

let chatBusy=false;
async function sendChat(text) {
  const clean=String(text||'').trim();if(!clean||chatBusy||deletingMessages)return;
  stopSpeech();
  chatBusy=true;const button=chatForm.querySelector('[type=submit]');button.disabled=true;feedback('正在发送…');
  try{
    const response=await fetch('/api/chat',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({message:clean,...clientTimeContext()}),signal:AbortSignal.timeout(120000)});
    const data=await response.json();if(!response.ok)throw new Error(data.error||'发送失败，请重试');
    applyPrefs(data.prefs);
    (data.controls || []).forEach(applyPlayerControl);
    if(data.message)appendMessage(data.message,true);
    if('nowPlaying' in data)renderNowPlaying(data.nowPlaying,data.queue||[],data.playbackRevision??data.nowPlaying?.playbackRevision??0,data);
    (data.speeches||[]).forEach(dispatchSpeech);dispatchSpeech(data.speech);feedback(data.serviceError||'',Boolean(data.serviceError));
  }catch(error){chatInput.value=clean;feedback(error.name==='TimeoutError'?'响应超时，请检查连接后重试':error.message,true)}
  finally{chatBusy=false;button.disabled=false}
}

chatForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const val = chatInput.value;
  chatInput.value = '';
  await sendChat(val);
});

document.querySelectorAll('.chip').forEach((chip) => {
  chip.addEventListener('click', () => sendChat(chip.dataset.prompt === '安静听歌' && quietRadio ? '恢复播报' : chip.dataset.prompt));
});

async function loadProfile() {
  const [tasteRes, planRes] = await Promise.all([fetch('/api/taste'), fetch('/api/plan/today')]);
  const tasteData = await tasteRes.json();
  const planData = await planRes.json();
  document.getElementById('taste-editor').value = tasteData.corpus?.taste || '';
  const slots = planData.plan?.slots || [];
  document.getElementById('plan-list').innerHTML = slots
    .map((s) => `<div class="plan-slot"><strong>${s.time} · ${escapeHtml({'daily-plan':'每日规划',morning:'早间唤醒','deep-work':'午后专注','late-night':'深夜电台'}[s.phase] || s.phase)}</strong><div class="muted">${escapeHtml(s.note)}</div></div>`)
    .join('');
}

document.getElementById('btn-save-taste').addEventListener('click', async () => {
  const taste = document.getElementById('taste-editor').value;
  const res = await fetch('/api/taste', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ taste }),
  });
  if (res.ok) {
    document.getElementById('taste-msg').textContent = '已保存到本地 user/taste.md';
  }
});

const settingsView = new SettingsView({loadProfile, playSpeech:playTtsOnDemand, onSaved: () => { syncSnapshot().catch(() => {}); }});

async function syncSnapshot() {
  const response=await fetch('/api/now');if(!response.ok)throw new Error('snapshot failed');
  const data=await response.json();
  document.getElementById('brain-tag').textContent='· '+data.brain+(data.brainConfigured?'':' · 未配置');
  applyPrefs(data.prefs);
  syncOnboarding(data.onboarding).catch(()=>{});
  renderNowPlaying(data.nowPlaying,data.queue,data.playbackRevision,data);
  if((Number(data.historyRevision)||0)>=historyRevision){
    if((Number(data.historyRevision)||0)>historyRevision){chatLog.replaceChildren();renderedMessages.clear()}
    historyRevision=Number(data.historyRevision)||0;
    (data.messages||[]).forEach(message=>appendMessage(message,false,true));
  }
}
let onboardingSync = null;
async function syncOnboarding(data) {
  if (data) settingsView.applyOnboarding(data);
  if (!data || (data.status !== 'pending' && !data.needsGreeting) || !data.configured || !data.autoEligible || onboardingSync) return;
  onboardingSync = (async () => {
    const response=await fetch('/api/onboarding/start',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({automatic:true,...clientTimeContext()})});
    const result=await response.json();if(response.ok&&result.ok)settingsView.applyOnboarding(result);
  })();
  try { await onboardingSync; } finally { onboardingSync=null; }
}
function setConnection(connected) {
  document.body.dataset.connected = String(connected);
  wsBadge.textContent = connected ? '已连接' : '重连中';
  footerStatus.textContent = connected ? '已连接' : '重连中';
  document.getElementById('network-state').textContent = navigator.onLine ? '网络已连接' : '网络离线';
  document.getElementById('on-air-label').textContent = connected ? '实时在线' : '服务重连中';
}
window.addEventListener('online', () => setConnection(document.body.dataset.connected === 'true'));
window.addEventListener('offline', () => setConnection(false));
function connectStream() {
  const proto=location.protocol==='https:'?'wss:':'ws:';
  const ws=new WebSocket(proto+'//'+location.host+'/stream');
  ws.addEventListener('open',()=>{setConnection(true);syncSnapshot().catch(()=>{})});
  ws.addEventListener('close',()=>{setConnection(false);setTimeout(connectStream,2500)});
  ws.addEventListener('message',event=>{
    try{
      const {type,payload}=JSON.parse(event.data);
      if(type==='candidates_staged'){const first=payload.pendingCandidates?.tracks?.[0];if(first?.source==='ncm'&&/^ncm:\d+$/.test(first.id)){candidatePreload.src='/api/music/stream/ncm/'+first.id.slice(4);candidatePreload.load();}}
      if(type==='memory_updated'){prefetchedTrackId=null;prefetchedNextTrack=null;window.dispatchEvent(new Event('claudio-memory-updated'));}
      if(type==='config_updated')syncSnapshot().catch(() => {});
      if(type==='prefs_updated')applyPrefs(payload.prefs);
      if(type==='player_control')applyPlayerControl(payload);
      if(type==='chat_message'&&payload.role==='user')stopSpeech();
      if(type==='chat_message'||type==='chat_delta')appendMessage(payload,type==='chat_message');
      if(type==='chat_speech')dispatchSpeech(payload);
      if(type==='onboarding_message'){appendMessage(payload,true);dispatchSpeech(payload);settingsView.refreshOnboarding().catch(()=>{})}
      if(type==='onboarding_completed'){feedback(payload.playlistError||'个人档案和首份歌单已保存');settingsView.profileLoaded=false;settingsView.refreshOnboarding().catch(()=>{});if(document.getElementById('settings-personal').open)loadProfile().catch(()=>{})}
      if(type==='onboarding_skipped')settingsView.refreshOnboarding().catch(()=>{});
      if(type==='chat_history_deleted')applyChatDeletion(payload);
      receivePlayerEvent(type,payload,{renderNowPlaying,renderQueue});
      if(type==='dj_speech')dispatchSpeech(payload);
      if(type==='chat_status'&&chatBusy)feedback(payload.message);
      if(type==='service_error')feedback(payload.message,true);
      if(type==='service_warning')feedback(payload.message,false);
    }catch(error){console.error('[WS] dispatch failed',error.message);footerStatus.textContent='同步异常'}
  });
}
if(window.claudioDesktop){
  document.body.classList.add('desktop-app');
  document.getElementById('widget-hide').addEventListener('click',()=>window.claudioDesktop.hide());
  window.claudioDesktop.onAction(action=>{performVolumeAction(action);if(action==='play-pause')document.getElementById('btn-play').click();if(action==='next')switchToNextNow();if(action==='settings')hud.open('settings');if(action==='visual')hud.open('visual')});
}
connectStream();syncSnapshot().catch(()=>{footerStatus.textContent='连接失败 · 正在重试'});

musicAudio.addEventListener('waiting', () => listening.sample(performance.now(), false));
musicAudio.addEventListener('seeking', () => listening.sample(performance.now(), false));
musicAudio.addEventListener('seeked', () => listening.sample(performance.now(), !musicAudio.paused));
