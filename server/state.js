import {emptyFocus,mergeFocus} from './session-focus.js';
import {filterAndDiversifyTracks,diversityState,trackStyle,artistNames,artistKey,dayKey} from './music-diversity.js';
export {filterAndDiversifyTracks} from './music-diversity.js';
import {normalizeTimezone} from './time-context.js';
import {normalizeUserPersona} from './radio-profile.js';
import {MemoryArchive} from './memory-archive.js';
import {emptyPersonalMemory,normalizeFact,memoryKey,legacyMemoryId,factsFromProfile,memoryMatches} from './memory-facts.js';
import {readManagedProfile,eraseManagedProfileFacts} from './memory-profile.js';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { config } from './config.js';

/**
 * 第二层：STATE.DB — 状态与记忆持久化
 * 管理四张核心逻辑表：messages · plays · plan · prefs
 * 默认采用零依赖 JSON 文件持久化，接口与 db/schema.sql 对齐，可按需替换为 better-sqlite3。
 */
// Keep historical records intact, but never resume tracks from a retired provider.
const supportedStoredTrack = track => track && /^ncm:\d{1,20}$/.test(String(track.id||'')) && (!track.source || track.source==='ncm');
const DEFAULT_STATE = {
  onboarding: {status: 'pending', timezone: null, utcOffsetMinutes: null, playlistStatus: null, collectedTurns: [], turnCount: 0, profileUpdatedAt: null, sessionId: null, lastError: null},
  personalMemory: emptyPersonalMemory(),
  pendingSuggestion: null,
  sessionFocus: emptyFocus(),
  pendingCandidates: null,
  musicSignals: [],
  messages: [],
  historyRevision: 0,
  plays: [],
  playHistory: [],
  musicCooldowns: [],
  artistDailyCounts: null,
  queue: [],
  queueRevision: 0,
  queueRefillBlocked: false,
  nowPlaying: null,
  playbackRevision: 0,
  plan: {},
  prefs: {
    userPersona: '',
    theme: 'light',
    volume: 0.75,
    ttsVolume: 1,
    upnpEnabled: false,
    autoDj: true,
    quietRadio: false,
    playbackPaused: false,
  },
  traces: [],
  agent: { lastEmotion: null, tasteNotes: [], likedTracks: [], events: [] },
};

export class StateStore {
  constructor(filePath, {userDir=null}={}) {
    this.filePath = filePath;
    this.userDir = userDir;
    this.data = this._load();
    if(!this.data.artistDailyCounts){
      for(const play of this.data.plays||[])this._countArtistPlay(play);
    }
    this.archive = new MemoryArchive(filePath + '.memory', {message:this.data.messages,play:this.data.plays,taste:this.data.agent.tasteNotes,like:this.data.agent.likedTracks,event:this.data.agent.events});
    this._finishMessageDeletion();
    this._finishMemoryDeletion();
    this.importProfileMemory();
    const suggestion=this.getPendingSuggestion();if(suggestion)this._scheduleSuggestionExpiry(suggestion);
  }

  _load() {
    try {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
      if (fs.existsSync(this.filePath)) {
        const parsed = JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
        return {
          ...structuredClone(DEFAULT_STATE),
          ...parsed,
          sessionFocus:emptyFocus(),pendingCandidates:null,
          playHistory:(Array.isArray(parsed.playHistory)?parsed.playHistory:(parsed.plays||[]).map(t=>({...t,id:t.trackId||t.id}))).filter(t=>t&&t.title&&t.artist&&t.playedAt).slice(-50),
          musicCooldowns:(Array.isArray(parsed.musicCooldowns)?parsed.musicCooldowns:[]).filter(t=>t?.expiresAt>Date.now()).slice(-20),
          pendingSuggestion:parsed.pendingSuggestion?.tracks?.some(supportedStoredTrack)?{...parsed.pendingSuggestion,tracks:parsed.pendingSuggestion.tracks.filter(supportedStoredTrack).slice(0,2),accepted:false,forceNow:false}:null,
          musicSignals:Array.isArray(parsed.musicSignals)?parsed.musicSignals.filter(v=>v&&typeof v.name==='string'&&Array.isArray(v.sourceIds)).slice(-100):[],
          personalMemory: {...emptyPersonalMemory(), ...(parsed.personalMemory||{})},
          nowPlaying:supportedStoredTrack(parsed.nowPlaying)?parsed.nowPlaying:null,
          queue:Array.isArray(parsed.queue)?parsed.queue.filter(supportedStoredTrack):[],
          onboarding: { ...structuredClone(DEFAULT_STATE.onboarding), ...(parsed.onboarding || {}) },
          prefs: { ...DEFAULT_STATE.prefs, ...(parsed.prefs || {}), theme: 'light' },
          agent: { ...structuredClone(DEFAULT_STATE.agent), ...(parsed.agent || {}) },
        };
      }
    } catch (err) {
      throw new Error('读取记忆状态失败，已停止以保护原文件：'+err.message);
    }
    return structuredClone(DEFAULT_STATE);
  }

  _save() {
    try {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
      const temp=this.filePath+'.tmp';
      fs.writeFileSync(temp,JSON.stringify(this.data,null,2),'utf8');
      fs.renameSync(temp,this.filePath);
    } catch (err) {
      throw new Error('保存记忆状态失败：'+err.message);
    }
  }

  // Candidates are not the playback queue. Only explicit acceptance can commit them.
  _scheduleSuggestionExpiry(value){
    clearTimeout(this.suggestionTimer);
    this.suggestionTimer=setTimeout(()=>{if(this.data.pendingSuggestion?.id===value.id)this.clearPendingSuggestion()},Math.max(1,Math.min(300000,value.expiresAt-Date.now()))+1);this.suggestionTimer.unref();
  }
  getPendingSuggestion(now=Date.now()) {
    const value=this.data.pendingSuggestion;
    if(!value)return null;
    if(!value.id||!Array.isArray(value.tracks)||!Number.isFinite(value.expiresAt)||value.expiresAt<=now){this.clearPendingSuggestion();return null}
    return structuredClone(value);
  }
  setPendingSuggestion(value) {
    clearTimeout(this.suggestionTimer);
    if(!value){this.data.pendingSuggestion=null;this._save();return null}
    const now=Date.now();
    this.data.pendingSuggestion={...structuredClone(value),id:value.id||crypto.randomUUID(),tracks:(value.tracks||[]).filter(supportedStoredTrack).slice(0,2),createdAt:now,expiresAt:now+300000};
    this._save();
    this._scheduleSuggestionExpiry(this.data.pendingSuggestion);
    return this.getPendingSuggestion();
  }
  updatePendingSuggestion(id,patch) {
    const value=this.getPendingSuggestion();if(!value||value.id!==id)return null;
    this.data.pendingSuggestion={...value,...structuredClone(patch),id:value.id,createdAt:value.createdAt,expiresAt:value.expiresAt};this._save();return this.getPendingSuggestion();
  }
  clearPendingSuggestion(){clearTimeout(this.suggestionTimer);if(this.data.pendingSuggestion){this.data.pendingSuggestion=null;this._save()}}

  getSessionFocus(){
    this.getPendingCandidates();return structuredClone(this.data.sessionFocus||emptyFocus());
  }
  updateSessionFocus(patch={}, {reset=false}={}){
    if(reset)this.clearPendingCandidates();
    this.data.sessionFocus=mergeFocus(this.data.sessionFocus,patch,reset);this._save();return this.getSessionFocus();
  }
  getPendingCandidates(now=Date.now()){
    const value=this.data.pendingCandidates;
    if(value&&value.expiresAt<=now){this.clearPendingCandidates();return null;}
    return value?structuredClone(value):null;
  }
  stageCandidates({label='',tracks=[],reason=''}){
    const value={id:crypto.randomUUID(),label,reason,tracks:structuredClone(tracks),createdAt:Date.now(),expiresAt:Date.now()+300000};
    clearTimeout(this.candidatesTimer);this.data.pendingCandidates=value;
    this.data.sessionFocus=mergeFocus(this.data.sessionFocus,{pendingCandidates:value});this._save();
    this.candidatesTimer=setTimeout(()=>{if(this.data.pendingCandidates?.id===value.id)this.clearPendingCandidates()},300001);this.candidatesTimer.unref();
    return this.getPendingCandidates();
  }
  clearPendingCandidates(){
    clearTimeout(this.candidatesTimer);
    if(this.data.pendingCandidates||this.data.sessionFocus?.pendingCandidates){this.data.pendingCandidates=null;this.data.sessionFocus=mergeFocus(this.data.sessionFocus,{pendingCandidates:null});this._save();}
  }

  recordMusicSignal({kind='artist',name,sentiment,sourceId,expectedEpoch=this.getMemoryEpoch(),explicit=false}) {
    const message=this.data.messages.find(m=>m.id===sourceId&&m.role==='user');
    if(!message||expectedEpoch!==this.getMemoryEpoch()||this.data.personalMemory.excludedMessageIds.includes(sourceId))return false;
    if(/(?:不要|别|不用|不必|不想).{0,10}(?:记|收藏|保存)|不留痕|忘记/.test(message.text))return false;
    name=String(name||'').trim().slice(0,100);
    if(!name||!['artist','genre','track'].includes(kind)||!['positive','negative','neutral'].includes(sentiment))return false;
    // Require literal user evidence; classifiers cannot invent preferences.
    if(!explicit&&!memoryKey(message.text).includes(memoryKey(name)))return false;
    const key=kind+':'+memoryKey(name),signals=this.data.musicSignals||[];
    let item=signals.find(v=>v.key===key);
    if(!item){item={key,kind,name,positive:0,negative:0,sourceIds:[]};signals.push(item)}
    if(item.sourceIds.includes(sourceId))return false;
    if(sentiment!=='neutral')item[sentiment]++;item.mentions=(item.mentions||0)+1;item.sourceIds.push(sourceId);item.sourceIds=item.sourceIds.slice(-20);item.updatedAt=new Date().toISOString();
    this.data.musicSignals=signals.slice(-100);
    if(sentiment!=='neutral'&&(sentiment==='negative'||explicit||item.positive>=2)){
      const category=sentiment==='negative'?'music_dislike':'music_like',subject=({artist:'歌手',genre:'曲风',track:'歌曲'})[kind]+'：'+name;
      const opposite=this.data.personalMemory.items.filter(v=>v.subject===subject&&v.category!==category).map(v=>v.id);
      this.applyMemoryFacts([{category,subject,value:name,confidence:explicit?1:.9,evidence:message.text,supersedes:opposite}],{sourceId,expectedEpoch,origin:'intent_signal'});
    }
    this._save();return true;
  }
  getMusicSignals(){return structuredClone(this.data.musicSignals||[])}
  getMusicAvoidance(){
    const result={exclude_artists:[],exclude_titles:[],exclude_genres:[]};
    for(const item of this.data.personalMemory.items.filter(v=>v.category==='music_dislike')){
      const field=item.subject.startsWith('歌手：')?'exclude_artists':item.subject.startsWith('歌曲：')?'exclude_titles':item.subject.startsWith('曲风：')?'exclude_genres':null;
      if(field)result[field].push(item.value);
    }
    return result;
  }

  getOnboarding() { return structuredClone(this.data.onboarding); }

  updateOnboarding(patch) {
    const previous = this.data.onboarding;
    const next = {...previous, ...structuredClone(patch)};
    if (!['pending', 'in_progress', 'completed', 'skipped'].includes(next.status)) throw new Error('无效建档状态');
    next.timezone = normalizeTimezone(next.timezone);
    this.data.onboarding = next;
    try { this._save(); } catch (error) { this.data.onboarding = previous; throw error; }
    return this.getOnboarding();
  }

  addMessage({ id = crypto.randomUUID(), role, text, audioUrl = null, audioParts = null, reason = null, playlist = null }) {
    this._finishMessageDeletion();
    const msg = {
      id,
      role,
      text,
      audioUrl,
      ...(audioParts ? {audioParts:[...audioParts]} : {}),
      reason,
      createdAt: new Date().toISOString(),
      historyRevision: this.getHistoryRevision(),
      ...(playlist ? {playlist:structuredClone(playlist)} : {}),
    };
    this.archive.append('message',msg);
    this.data.messages.push(msg);
    if (this.data.messages.length > 200) {
      this.data.messages = this.data.messages.slice(-200);
      const live=new Set(this.data.messages.map(item=>item.id));this.data.personalMemory.excludedMessageIds=this.data.personalMemory.excludedMessageIds.filter(id=>live.has(id));
    }
    this._save();
    return msg;
  }

  attachMessageAudio(id, audioUrl) {
    const message = this.data.messages.find(item => item.id === id);
    if (!message) return null;
    const previous = message.audioUrl;
    message.audioUrl = audioUrl;
    try { this._save(); } catch (error) { message.audioUrl = previous; throw error; }
    return {...message};
  }

  attachMessageAudioParts(id,parts){
    const message=this.data.messages.find(item=>item.id===id);if(!message)return null;
    const previous={audioUrl:message.audioUrl,audioParts:message.audioParts};
    message.audioParts=[...parts];message.audioUrl=parts[0]||null;
    try{this._save()}catch(error){Object.assign(message,previous);throw error}return {...message};
  }

  getHistoryRevision() { return Number(this.data.historyRevision)||0; }

  _finishMessageDeletion() {
    const pending=this.data.pendingMessageDeletion;if(!pending)return 0;
    const removed=this.archive.removeMessages(pending);
    delete this.data.pendingMessageDeletion;
    try{this._save()}catch(error){this.data.pendingMessageDeletion=pending;throw error}
    return removed;
  }

  deleteMessages({id=null,all=false}={}) {
    if(!all&&(typeof id!=='string'||!id))throw new Error('请选择要删除的对话');
    this._finishMessageDeletion();
    const previous=this.data;
    this.data={...previous,messages:previous.messages.filter(message=>!all&&message.id!==id),historyRevision:this.getHistoryRevision()+1,pendingMessageDeletion:{id,all}};
    try{this._save()}catch(error){this.data=previous;throw error}
    // Durable intent is saved first; startup completes any interrupted archive rewrite.
    const deleted=this._finishMessageDeletion();
    return {deleted,id,all,historyRevision:this.getHistoryRevision()};
  }

  getRecentMessages(limit = 12) {
    return this.data.messages.slice(-limit);
  }

  recordPlay(track, status = 'playing') {
    const entry = {
      id: crypto.randomUUID(),
      trackId: track.id || track.trackId || null,
      title: track.title || 'Unknown Title',
      artist: track.artist || 'Unknown Artist',
      url: track.url || null,
      durationSec: track.durationSec || 180,
      status,
      liked: Boolean(track.liked),
      playedAt: new Date().toISOString(),
    };
    this._countArtistPlay({...track,playedAt:entry.playedAt});
    this.data.playHistory.push({id:track.trackId||track.id,title:entry.title,artist:entry.artist,artistNames:artistNames(track),playedAt:entry.playedAt,style:trackStyle(track)});
    this.data.playHistory=this.data.playHistory.slice(-50);
    this.archive.append('play',entry);
    this.data.plays.push(entry);
    if (this.data.plays.length > 300) {
      this.data.plays = this.data.plays.slice(-300);
    }
    this._save();
    return entry;
  }

  getRecentPlays(limit = 10) {
    return this.data.plays.slice(-limit);
  }

  _countArtistPlay(track){
    const date=dayKey(Date.parse(track.playedAt)||Date.now(),this.data.onboarding.timezone);
    const today=dayKey(Date.now(),this.data.onboarding.timezone);if(date!==today)return;
    if(this.data.artistDailyCounts?.date!==date)this.data.artistDailyCounts={date,artists:{}};
    for(const name of artistNames(track)){const key=artistKey(name),old=this.data.artistDailyCounts.artists[key];Object.defineProperty(this.data.artistDailyCounts.artists,key,{value:{name,count:(old?.count||0)+1},enumerable:true,writable:true,configurable:true});}
  }
  getPlayHistory(){return structuredClone(this.data.playHistory)}
  getPlaybackDiversity(options={}){return diversityState(this,options)}
  filterAndDiversifyTracks(tracks,options={}){return filterAndDiversifyTracks(tracks,this,options)}
  cooldownCurrentMusic({now=Date.now(),durationMs=30*60*1000,requestedStyle=''}={}){
    const track=this.getNowPlaying();if(!track)return;
    this.data.musicCooldowns=[...(this.data.musicCooldowns||[]).filter(c=>c.expiresAt>now).map(c=>({...c,styles:(c.styles||[]).filter(s=>artistKey(s)!==artistKey(requestedStyle))})),{artists:artistNames(track),styles:trackStyle(track)&&artistKey(trackStyle(track))!==artistKey(requestedStyle)?[trackStyle(track)]:[],expiresAt:now+durationMs}].slice(-20);this._save();
  }

  setNowPlaying(track) {
    this.clearPendingSuggestion();
    this.data.playbackRevision = (Number(this.data.playbackRevision) || 0) + 1;
    this.data.nowPlaying = track
      ? { ...track, playbackRevision: this.data.playbackRevision, startedAt: new Date().toISOString() }
      : null;
    if (track) {
      this.recordPlay(track, 'playing');
    }
    this._save();
    return this.data.nowPlaying;
  }

  getPlaybackRevision() { return Number(this.data.playbackRevision) || 0; }

  getNowPlaying() {
    const track = this.data.nowPlaying;
    return track ? {...track, liked: this.data.agent.likedTracks.some(item => item.id === track.id)} : null;
  }

  getQueueRevision() { return Number(this.data.queueRevision) || 0; }
  isQueueRefillBlocked() { return this.data.queueRefillBlocked === true; }
  getQueueSnapshot() { return {queue:this.getQueue(),queueRevision:this.getQueueRevision(),queueRefillBlocked:this.isQueueRefillBlocked()}; }

  setQueue(tracks, {refillBlocked=this.isQueueRefillBlocked()}={}) {
    this.data.queue = Array.isArray(tracks) ? tracks : [];
    this.data.queueRevision = this.getQueueRevision() + 1;
    this.data.queueRefillBlocked = refillBlocked;
    this._save();
    return this.data.queue;
  }

  enqueue(tracks) {
    const list = Array.isArray(tracks) ? tracks : [tracks];
    this.data.queue.push(...list);
    this.data.queueRevision = this.getQueueRevision() + 1;
    this._save();
    return this.data.queue;
  }

  getQueue() {
    return this.data.queue;
  }

  shiftNextTrack() {
    if (!this.data.queue.length) return null;
    const next = this.data.queue.shift();
    this.data.queueRevision = this.getQueueRevision() + 1;
    return this.setNowPlaying(next);
  }

  savePlan(dateStr, slots) {
    this.data.plan[dateStr] = {
      date: dateStr,
      slots,
      createdAt: new Date().toISOString(),
    };
    this._save();
    return this.data.plan[dateStr];
  }

  getPlan(dateStr) {
    return this.data.plan[dateStr] || null;
  }

  getPrefs() {
    return { ...this.data.prefs, theme: 'light' };
  }

  updatePrefs(patch) {
    if (Object.hasOwn(patch, 'userPersona')) patch = {...patch, userPersona: normalizeUserPersona(patch.userPersona)};
    this.data.prefs = { ...this.data.prefs, ...patch, theme: 'light' };
    this._save();
    return this.getPrefs();
  }

  getAgentMemory() { return structuredClone(this.data.agent); }
  getAgentContext(query='') {
    const memory=this.getAgentMemory(),words=String(query).toLowerCase().slice(0,512).match(/[a-z0-9]{2,}|[\u3400-\u9fff]{2,}/g)||[];
    const terms=[...new Set(words.flatMap(word=>/^[\u3400-\u9fff]+$/.test(word)?Array.from({length:Math.min(word.length,100)},(_,i)=>[2,3,4].map(n=>word.slice(i,i+n)).filter(t=>t.length>=2)).flat():[word]))].slice(0,200);
    const select=(items,limit)=>items.map((item,index)=>{const serialized=JSON.stringify(item).toLowerCase();return {item,index,score:(query&&serialized.includes(String(query).toLowerCase())?10:0)+terms.reduce((n,term)=>n+(serialized.includes(term)?1:0),0)}}).sort((a,b)=>b.score-a.score||b.index-a.index).slice(0,limit).sort((a,b)=>a.index-b.index).map(({item})=>item);
    if(memory.lastEmotion && Date.now()-Date.parse(memory.lastEmotion.at)>24*3600000)memory.lastEmotion=null;
    return {...memory,tasteNotes:select(memory.tasteNotes,30).map(note=>({...note,text:note.text.slice(0,800)})),likedTracks:select(memory.likedTracks,60),events:memory.events.slice(-120)};
  }
  getMemorySummary() { return {...this.archive.summary(),facts:this.data.personalMemory.items.filter(item=>!item.expiresAt||Date.parse(item.expiresAt)>Date.now()).length,revision:this.getMemoryRevision(),memoryCount:this.data.personalMemory.items.length+this.data.agent.tasteNotes.length+this.data.agent.likedTracks.length,tasteNotes:this.data.agent.tasteNotes.length,likedTracks:this.data.agent.likedTracks.length,contextLimits:{messages:6,plays:8,tasteNotes:30,likedTracks:60,events:120}}; }

  getMemoryRevision() { return this.data.personalMemory.revision; }
  getMemoryEpoch() { return this.data.personalMemory.epoch; }

  importProfileMemory(record=null) {
    if(!record && this.data.personalMemory.profileImported)return;
    let saved=record;
    if(!saved){try{saved=readManagedProfile(this.userDir)}catch{console.warn('[memory] 现有档案无法读取，已保留原文件');return}}
    if(!saved)return;
    this.applyMemoryFacts(factsFromProfile(saved.profile),{origin:'profile'});
    this.data.personalMemory.profileImported=true;this.data.personalMemory.profileManaged=true;this._save();
  }

  applyMemoryFacts(facts,{sourceId=null,expectedEpoch=this.getMemoryEpoch(),origin='conversation',now=Date.now()}={}) {
    this._finishMemoryDeletion();
    if(expectedEpoch!==this.getMemoryEpoch() || this.data.personalMemory.excludedMessageIds.includes(sourceId))return false;
    const before=this.data.personalMemory,next=structuredClone(before);let changed=false;
    for(const raw of facts) {
      const fact=normalizeFact(raw,{now});if(!fact)continue;
      const mayReplace=item=>item.category===fact.category||['music_like','music_dislike'].includes(item.category)&&['music_like','music_dislike'].includes(fact.category);
      fact.supersedes=fact.supersedes.filter(id=>next.items.some(item=>item.id===id&&mayReplace(item)));
      const replaced=next.items.filter(item=>fact.supersedes.includes(item.id));
      const old=next.items.find(item=>item.category===fact.category&&(memoryKey(item.subject)===memoryKey(fact.subject)||memoryKey(item.value)===memoryKey(fact.value)));
      next.items=next.items.filter(item=>item===old||!fact.supersedes.includes(item.id));
      const stamp=new Date(now).toISOString();
      const liveSources=new Set(this.data.messages.map(item=>item.id));
      const sources=[...new Set([...(old?.sourceIds||[]),...replaced.flatMap(item=>item.sourceIds||[]),...(sourceId?[sourceId]:[])])].filter(id=>liveSources.has(id));
      const bindings=[...(old?.profileBindings||[]),...replaced.flatMap(item=>item.profileBindings||[]),...(origin==='profile'?[{category:fact.category,value:fact.value}]:[])];
      const profileBindings=[...new Map(bindings.map(item=>[item.category+':'+memoryKey(item.value),item])).values()];
      const item={...fact,profileBindings,id:old?.id||crypto.randomUUID(),origin:old?.origin==='profile'?'profile':origin,sourceIds:sources,createdAt:old?.createdAt||stamp,updatedAt:stamp};
      if(old)Object.assign(old,item);else next.items.push(item);changed=true;
    }
    if(!changed)return false;
    next.revision++;this.data.personalMemory=next;
    try{this._save()}catch(error){this.data.personalMemory=before;throw error}
    return true;
  }

  listPersonalMemory({query='',category='',offset=0,limit=40,now=Date.now()}={}) {
    const items=this.data.personalMemory.items.map(item=>({...item,expired:Boolean(item.expiresAt&&Date.parse(item.expiresAt)<=now)}));
    for(const note of this.data.agent.tasteNotes)items.push({id:legacyMemoryId('taste',note),category:'legacy',subject:'旧偏好原文（待整理）',value:note.text,updatedAt:note.at,origin:'legacy',expired:false});
    for(const track of this.data.agent.likedTracks)items.push({id:legacyMemoryId('like',track),category:'liked_track',subject:'喜欢的歌曲',value:[track.title,track.artist].filter(Boolean).join(' — '),updatedAt:track.at,origin:'explicit_like',expired:false});
    const found=items.filter(item=>(!category||item.category===category)&&memoryMatches(item,String(query).slice(0,100))).sort((a,b)=>String(b.updatedAt).localeCompare(String(a.updatedAt)));
    offset=Math.max(0,Math.min(100000,Number(offset)||0));limit=Math.max(1,Math.min(100,Number(limit)||40));
    return {items:structuredClone(found.slice(offset,offset+limit)),total:found.length,offset,limit,revision:this.getMemoryRevision()};
  }

  getPersonalMemoryContext(query='',{now=Date.now()}={}) {
    return this.data.personalMemory.items.filter(item=>!item.expiresAt||Date.parse(item.expiresAt)>now)
      .map(item=>({item,score:(item.category==='nickname'?10:item.category==='music_dislike'?5:0)+(memoryMatches(item,query)?1:0)})).sort((a,b)=>b.score-a.score||b.item.updatedAt.localeCompare(a.item.updatedAt)).slice(0,40)
      .map(({item})=>({category:item.category,subject:item.subject,value:item.value,updatedAt:item.updatedAt,expiresAt:item.expiresAt}));
  }

  getContextMessages(limit=6) {
    const ignored=new Set(this.data.personalMemory.excludedMessageIds);let blocked=false;
    return this.data.messages.filter(message=>{if(message.role==='user')blocked=ignored.has(message.id);return !blocked&&!ignored.has(message.id)}).slice(-limit);
  }

  _finishMemoryDeletion() {
    const pending=this.data.pendingMemoryDeletion;if(!pending)return;
    this.archive.removePersonalMemory(pending);
    eraseManagedProfileFacts(this.userDir,pending);
    delete this.data.pendingMemoryDeletion;
    try{this._save()}catch(error){this.data.pendingMemoryDeletion=pending;throw error}
  }

  deletePersonalMemory({id=null,all=false,revision}={}) {
    this._finishMemoryDeletion();
    if(revision!==this.getMemoryRevision())throw Object.assign(new Error('记忆已更新，请刷新后重新选择'),{status:409});
    const selected=this.listPersonalMemory({limit:100}).items.find(item=>item.id===id) || this.data.personalMemory.items.find(item=>item.id===id) ||
      this.data.agent.tasteNotes.map(note=>({id:legacyMemoryId('taste',note),category:'legacy',value:note.text})).find(item=>item.id===id) ||
      this.data.agent.likedTracks.map(track=>({id:legacyMemoryId('like',track),category:'liked_track',value:track.title})).find(item=>item.id===id);
    if(!all&&!selected)throw Object.assign(new Error('该条记忆不存在'),{status:404});
    const previous=this.data,next=structuredClone(previous),memory=next.personalMemory;
    const removed=memory.items.filter(item=>all||item.id===id);
    memory.items=memory.items.filter(item=>!all&&item.id!==id);
    const suppressed=all||removed.some(item=>item.origin==='profile')?next.messages.map(m=>m.id):removed.flatMap(item=>item.sourceIds||[]);
    // Old preference notes had no message IDs. Match the exact original text once, never retain it as a tombstone.
    if(selected?.category==='legacy')suppressed.push(...next.messages.filter(m=>m.role==='user'&&m.text===selected.value).map(m=>m.id));
    memory.excludedMessageIds=[...new Set([...memory.excludedMessageIds,...suppressed])];
    memory.revision++;memory.epoch++;memory.profileImported=true;
    next.agent.tasteNotes=next.agent.tasteNotes.filter(note=>!all&&legacyMemoryId('taste',note)!==id);
    next.agent.likedTracks=next.agent.likedTracks.filter(track=>!all&&legacyMemoryId('like',track)!==id);
    if(all||selected?.category==='emotion')next.agent.lastEmotion=null;
    const removedLikes=new Set(previous.agent.likedTracks.filter(track=>all||legacyMemoryId('like',track)===id).map(track=>track.id));
    for(const track of [next.nowPlaying,...next.queue,...next.plays].filter(Boolean))if(removedLikes.has(track.id||track.trackId))track.liked=false;
    for(const track of next.queue)for(const key of ['introSay','introAudioUrl','introReason','introAnnounced','introVersion','introKey','introSource'])delete track[key];
    if(next.onboarding.status==='in_progress')next.onboarding={...next.onboarding,status:'skipped',collectedTurns:[],turnCount:0,sessionId:null,lastError:null};
    next.musicSignals=(next.musicSignals||[]).filter(signal=>!all&&!removed.some(item=>memoryKey(item.value)===memoryKey(signal.name)));
    next.pendingSuggestion=null;next.pendingCandidates=null;next.sessionFocus=emptyFocus();
    next.pendingMemoryDeletion={all,ids:all?[]:[id],facts:removed.flatMap(item=>[item,...(item.profileBindings||[])])};this.data=next;
    try{this._save()}catch(error){this.data=previous;throw error}
    this._finishMemoryDeletion();
    return {deleted:all?removed.length+previous.agent.tasteNotes.length+previous.agent.likedTracks.length:1,revision:memory.revision};
  }

  setEmotion(emotion) {
    if (!emotion?.label) return;
    this.data.agent.lastEmotion = { ...emotion, at: new Date().toISOString() };
    this._save();
  }

  rememberTaste(userText) {
    const text = String(userText || '').trim();
    if (!text) return false;
    const notes = this.data.agent.tasteNotes;
    if (!notes.some(note => note.text === text)) {const note={text,at:new Date().toISOString()};this.archive.append('taste',note);notes.push(note);this.data.personalMemory.revision++}
    this._save();
    return true;
  }

  likeTrack(track) {
    if (!track?.id) return false;
    const likes = this.data.agent.likedTracks;
    if (!likes.some(item => item.id === track.id)) {const item={id:track.id,title:track.title,artist:track.artist,at:new Date().toISOString()};this.archive.append('like',item);likes.push(item);this.data.personalMemory.revision++}
    this._save();
    return true;
  }

  recordListeningEvent(event) {
    const allowed = ['track_skipped_early', 'track_completed', 'tts_replayed'];
    if (!allowed.includes(event?.type)) return null;
    const track = this.data.nowPlaying;
    const revision = Number(event.playbackRevision);
    if (event.type !== 'tts_replayed' && (!track || event.trackId !== track.id || revision !== this.getPlaybackRevision())) return null;
    if (event.type === 'tts_replayed' && !this.data.messages.some(m => m.id === event.messageId && m.audioUrl)) return null;
    const seconds = Number(event.playedSeconds);
    if (event.type !== 'tts_replayed' && (!Number.isFinite(seconds) || seconds < 0)) return null;
    if (event.type === 'track_skipped_early' && seconds >= 20) return null;
    if (event.type === 'track_completed' && (!(track.durationSec > 0) || seconds < track.durationSec * 0.8)) return null;
    const entry = {
      type: event.type, playbackRevision: revision,
      ...(event.type === 'tts_replayed' ? {messageId: event.messageId} : {trackId: track.id, title: track.title, artist: track.artist, playedSeconds: Math.round(seconds * 10) / 10}),
      at: new Date().toISOString(),
    };
    const events = this.data.agent.events;
    if (events.some(e => e.type === entry.type && (entry.type === 'tts_replayed' ? e.messageId === entry.messageId && Date.now() - Date.parse(e.at) < 1000 : e.playbackRevision === revision))) return null;
    this.archive.append('event',entry);
    events.push(entry);
    this.data.agent.events = events.slice(-120);
    this._save();
    return entry;
  }

  addTrace(source, detail) {
    this.data.traces.push({
      source,
      detail,
      at: new Date().toISOString(),
    });
    if (this.data.traces.length > 50) {
      this.data.traces = this.data.traces.slice(-50);
    }
    this._save();
  }

  getRecentTraces(limit = 8) {
    return this.data.traces.slice(-limit);
  }
}

export const state = new StateStore(config.paths.stateDbPath,{userDir:config.paths.userDir});
