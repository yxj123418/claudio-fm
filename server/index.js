import {memoryLearning} from './memory-learning.js';
import {createTrace,withTrace,audioMilestone} from './perf.js';
import {onboarding} from './onboarding.js';
import {storage,ttsCache} from './storage.js';
import {AlbumStore} from './albums.js';
import {streamNeteaseTrack,createLoginQr,checkLoginQr,getNeteaseLoginStatus} from './adapters/netease.js';
import {synthesizeSpeech,transcribeSpeech,getTtsStatus,serveSpeechStream} from './tts.js';
import {computeWithDeepSeek} from './deepseek.js';
import {isAiConfigured} from './ai-channels.js';
import {getTrackLyrics} from './lyrics.js';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config, getPublicConfig, updateRuntimeConfig } from './config.js';

import { state } from './state.js';
import {editPlaybackQueue} from './router.js';
import { streamHub } from './ws.js';
import { handleChatIntent, playNextInQueue, prepareNextTrack, announceUpcomingTrackIntro, refillRadioQueue } from './router.js';
import { loadUserCorpus,reloadContext,startContextRefresh,refreshEnvironment } from './context.js';
import { generateDailyPlan, getTodayDateStr, startScheduler } from './scheduler.js';

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.flac': 'audio/flac',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.aac': 'audio/aac',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload, null, 2);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

async function readJsonBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};
  return JSON.parse(raw);
}

function serveStaticFile(res, filePath) {
  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    return false;
  }
  const ext = path.extname(filePath).toLowerCase();
  res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
  fs.createReadStream(filePath).pipe(res);
  return true;
}

/**
 * 第四层 HTTP CONTRACT：PWA <-> Server 的 6 条核心契约 + 本地配置热更新接口
 */
export function createServer({authToken=null,desktop={},manageStorage=false} = {}) {
  const albums=new AlbumStore(config.paths.dataDir,storage.photos);
  let maintenance;const stopContextRefresh=startContextRefresh();


  const server = http.createServer(async (req, res) => {
    try {
      if(authToken && req.headers['x-claudio-token']!==authToken)return sendJson(res,403,{ok:false,error:'Forbidden'});
      const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
      const { pathname } = url;
      if (req.headers.origin && req.headers.origin!==url.origin) return sendJson(res,403,{ok:false,error:'Cross-origin request denied'});
      res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https:; media-src 'self' https: blob:; connect-src 'self' ws:; object-src 'none'; base-uri 'self'; frame-ancestors 'none'");
      res.setHeader('X-Content-Type-Options','nosniff');
      if(req.method==='GET'&&pathname==='/api/tts/stream')return await serveSpeechStream(req,res,url.searchParams.get('id'));
      if(req.method==='POST'&&pathname==='/api/perf/audio'){const body=await readJsonBody(req);return sendJson(res,200,{ok:audioMilestone(body.traceId,body.stage)})}
      if (req.method==='GET' && pathname==='/api/lyrics') {
        const id=url.searchParams.get('id');
        const track=[state.getNowPlaying(),...state.getQueue()].find(t=>t?.id===id);
        if(!track)return sendJson(res,404,{ok:false,error:'Unknown track'});
        const duration=Number(url.searchParams.get('duration'));
        const lyrics=await getTrackLyrics(track,{durationSec:duration>0&&duration<86400?duration:undefined,refresh:url.searchParams.get('refresh')==='1'});
        return sendJson(res,200,{ok:true,trackId:id,...lyrics});
      }

      if(req.method==='POST'&&pathname==='/api/speech/recognize'){
        const chunks=[];let size=0;for await(const chunk of req){size+=chunk.length;if(size>5*1024*1024)return sendJson(res,413,{ok:false,error:'录音过长，请控制在一分钟内'});chunks.push(chunk)}
        const text=await transcribeSpeech(Buffer.concat(chunks));return sendJson(res,200,{ok:true,text});
      }
      if(req.method==='POST'&&pathname==='/api/services/test'){
        const body=await readJsonBody(req);
        if(body.service==='ai'){
          const result=await computeWithDeepSeek({systemPrompt:'只输出 JSON: {"say":"连接正常","play":[],"reason":"connection_test"}',userPrompt:'测试连接'});
          const ok=!/^(missing_|deepseek_error:)/.test(result.reason||'');return sendJson(res,ok?200:502,{ok,message:ok?'AI 连接正常':result.say});
        }
        if(body.service==='tts'){
          const audioUrl=await synthesizeSpeech('你好，我是你的电台伙伴。',{useCache:false,allowFallback:false});return sendJson(res,audioUrl?200:502,{ok:Boolean(audioUrl),audioUrl,...getTtsStatus()});
        }
        return sendJson(res,400,{ok:false,error:'不支持的服务测试'});
      }
      if(req.method==='GET'&&pathname==='/api/music/status')return sendJson(res,200,{ok:true,...await getNeteaseLoginStatus({refresh:url.searchParams.get('refresh')==='1'})});
      if(req.method==='POST'&&pathname==='/api/music/login/qr')return sendJson(res,200,{ok:true,...await createLoginQr()});
      if(req.method==='GET'&&pathname==='/api/music/login/check'){
        const login=await checkLoginQr(url.searchParams.get('key'));
        if(login.code===803&&login.cookie)updateRuntimeConfig({ncm:{cookie:login.cookie}});
        return sendJson(res,200,{ok:true,code:login.code,message:login.message||'',loggedIn:login.code===803});
      }
      if(req.method==='GET'&&pathname.startsWith('/api/music/stream/ncm/'))return await streamNeteaseTrack(req,res,pathname.slice('/api/music/stream/ncm/'.length));

      if(req.method==='GET'&&pathname==='/api/memory')return sendJson(res,200,{ok:true,summary:state.getMemorySummary(),learning:{configured:isAiConfigured(config.deepseek),pending:memoryLearning.queue.length+(memoryLearning.running?1:0),error:memoryLearning.lastError},...state.listPersonalMemory({offset:url.searchParams.get('offset'),query:url.searchParams.get('q')||'',category:url.searchParams.get('type')||''})});
      if(req.method==='GET'&&pathname==='/api/history')return sendJson(res,200,{ok:true,...state.archive.page({offset:url.searchParams.get('offset'),query:url.searchParams.get('q')||'',type:url.searchParams.get('type')||''})});
      if(req.method==='DELETE'&&pathname==='/api/memory'){
        const body=await readJsonBody(req);
        if(body.confirmed!==true||!Number.isSafeInteger(body.revision)||(!body.all&&(typeof body.id!=='string'||!body.id||body.id.length>150)))return sendJson(res,400,{ok:false,error:'请明确确认永久删除并选择记忆'});
        const result=state.deletePersonalMemory({id:body.id,all:body.all===true,revision:body.revision});
        memoryLearning.discardPending();reloadContext();streamHub.broadcast('memory_updated',{revision:result.revision});
        return sendJson(res,200,{ok:true,...result});
      }
      if(req.method==='GET'&&pathname==='/api/album')return sendJson(res,200,{ok:true,...albums.public(),desktopAvailable:Boolean(desktop.pickPhotos)});
      if(req.method==='POST'&&pathname==='/api/album/import'){
        const body=await readJsonBody(req);if(!['files','folder'].includes(body.mode))return sendJson(res,400,{ok:false,error:'请选择照片或文件夹'});
        if(!desktop.pickPhotos)return sendJson(res,400,{ok:false,error:'请在桌面版选择本地照片'});
        const selected=await desktop.pickPhotos(body.mode);return sendJson(res,200,{ok:true,...albums.add(selected)});
      }
      if(req.method==='POST'&&pathname==='/api/album')return sendJson(res,200,{ok:true,...albums.update(await readJsonBody(req))});
      if(req.method==='GET'&&pathname.startsWith('/api/album/image/')){
        const bytes=await albums.image(pathname.slice('/api/album/image/'.length),desktop.decodePhoto);
        res.writeHead(200,{'Content-Type':'image/jpeg','Cache-Control':'no-store'});res.end(bytes);return;
      }
      if(req.method==='GET'&&pathname==='/api/storage')return sendJson(res,200,{ok:true,...storage.stats(),browser:{available:Boolean(desktop.cacheSize),bytes:desktop.cacheSize?await desktop.cacheSize():0}});
      if(req.method==='POST'&&pathname==='/api/storage/policy'){
        const policy=storage.savePolicy(await readJsonBody(req));storage.maintain();return sendJson(res,200,{ok:true,policy});
      }
      if(req.method==='POST'&&pathname==='/api/storage/clear'){
        await readJsonBody(req);
        const result=await storage.clear({clearBrowserCache:desktop.clearCache?()=>desktop.clearCache():undefined});
        return sendJson(res,200,{ok:true,...result});
      }
      if(req.method==='POST'&&pathname==='/api/storage/lease'){
        const body=await readJsonBody(req);if(typeof body.tts==='string'&&/^\/tts\/[a-f0-9]{16}\.(?:mp3|wav|ogg|flac|m4a)$/.test(body.tts))ttsCache().pin(path.basename(body.tts));
        return sendJson(res,200,{ok:true});
      }

      // Explicit chat deletion is separate from cache cleaning and long-term memory.
      if(req.method==='DELETE'&&pathname==='/api/messages'){
        const body=await readJsonBody(req);
        if(body.all!==true&&(typeof body.id!=='string'||!body.id||body.id.length>100))return sendJson(res,400,{ok:false,error:'请选择要删除的消息'});
        const result=state.deleteMessages(body.all===true?{all:true}:{id:body.id});
        streamHub.broadcast('chat_history_deleted',result);
        return sendJson(res,200,{ok:true,...result});
      }

      // 1. POST /api/chat
      if (req.method === 'POST' && pathname === '/api/chat') {
        const trace=createTrace();
        const body = await readJsonBody(req);
        onboarding.updateClientTime(body);
        const result = await withTrace(trace,()=>handleChatIntent(body.message || body.text || ''));
        trace.mark('t_response',performance.now()-trace.start);trace.log();
        result.traceId=trace.id;
        return sendJson(res, 200, { ok: true, ...result });
      }

      // 2. GET /api/now
      if (req.method === 'GET' && pathname === '/api/now') {
        return sendJson(res, 200, {
          ok: true,
          onboarding: onboarding.status(),
          brainConfigured: isAiConfigured(config.deepseek),
          brain: config.deepseek.model,
          nowPlaying: (()=>{const track=state.getNowPlaying();return track?.id?.startsWith('ncm:')?{...track,url:'/api/music/stream/ncm/'+track.id.slice(4)}:track})(),
          playbackRevision: state.getPlaybackRevision(),
          ...state.getQueueSnapshot(),
          messages: state.getRecentMessages(20),
          historyRevision: state.getHistoryRevision(),
          prefs: state.getPrefs(),
        });
      }

      if(req.method==='GET'&&pathname==='/api/queue')return sendJson(res,200,{ok:true,...state.getQueueSnapshot(),nowPlaying:state.getNowPlaying()});
      if(req.method==='POST'&&pathname==='/api/queue'){
        const result=await editPlaybackQueue(await readJsonBody(req));
        return sendJson(res,result.ok?200:result.error?.code==='queue_conflict'?409:400,result.ok?{ok:true,...result.data}:{...result,...state.getQueueSnapshot()});
      }

      if(req.method==='POST'&&pathname==='/api/radio/next-batch'){
        const added=await refillRadioQueue();
        return sendJson(res,200,{ok:true,added:added.length,...state.getQueueSnapshot(),nowPlaying:state.getNowPlaying(),playbackRevision:state.getPlaybackRevision()});
      }

      // 3. GET /api/next（支持 ?peek=1 预取，配合前端 prefetch 10s）
      if (['GET','POST'].includes(req.method) && pathname === '/api/next') {
        const peek = url.searchParams.get('peek') === '1';
        if (peek) {
          const nextTrack = await prepareNextTrack();
          return sendJson(res, 200, { ok: true, peek: true, nextTrack, ...state.getQueueSnapshot() });
        }
        const body=req.method==='POST'?await readJsonBody(req):{};
        const nextTrack = await playNextInQueue({expectedTrackId:body.expectedTrackId,expectedPlaybackRevision:body.expectedPlaybackRevision});
        return sendJson(res, 200, { ok: true, nowPlaying: nextTrack, ...state.getQueueSnapshot(), playbackRevision: state.getPlaybackRevision() });
      }

      // 尾奏提前开麦：在当前曲目结束前播报下一首串场 TTS（与音乐同时播放）
      if (req.method === 'POST' && pathname === '/api/announce-next') {
        const msg = announceUpcomingTrackIntro();
        return sendJson(res, 200, { ok: true, announced: Boolean(msg), message: msg });
      }

      // 4. GET /api/taste & PUT /api/taste（支持网页端直接编辑品味语料）
      if (req.method === 'GET' && pathname === '/api/taste') {
        return sendJson(res, 200, { ok: true, corpus: loadUserCorpus() });
      }
      if (req.method === 'PUT' && pathname === '/api/taste') {
        const body = await readJsonBody(req);
        if (typeof body.taste === 'string') {
          fs.writeFileSync(path.join(config.paths.userDir, 'taste.md'), body.taste, 'utf8');reloadContext();
        }
        return sendJson(res, 200, { ok: true, corpus: loadUserCorpus() });
      }

      // 5. GET /api/plan/today
      if (req.method === 'GET' && pathname === '/api/plan/today') {
        let plan = state.getPlan(getTodayDateStr());
        if (!plan) plan = await generateDailyPlan();
        return sendJson(res, 200, { ok: true, plan });
      }

      if (req.method === 'GET' && pathname === '/api/onboarding/status') {
        return sendJson(res, 200, {ok:true, ...onboarding.status()});
      }
      if (req.method === 'POST' && pathname === '/api/onboarding/start') {
        const body = await readJsonBody(req);
        return sendJson(res, 200, {ok:true, ...onboarding.start({force:body.force === true, automatic:body.automatic === true, timezone:body.timezone, utcOffsetMinutes:body.utcOffsetMinutes})});
      }
      if (req.method === 'POST' && pathname === '/api/onboarding/skip') {
        return sendJson(res, 200, {ok:true, ...await onboarding.skip()});
      }

      // 配置读写：GET /api/config & POST /api/config（热更新并写入 .env）
      if (req.method === 'GET' && pathname === '/api/config') {
        return sendJson(res, 200, { ok: true, config: getPublicConfig() });
      }
      if (req.method === 'POST' && pathname === '/api/config') {
        const body = await readJsonBody(req);
        const updated = updateRuntimeConfig(body);reloadContext();void refreshEnvironment();
        onboarding.updateClientTime(body);
        const started = config.deepseek.apiKey?.trim() ? onboarding.start() : {onboardingTriggered:false};
        streamHub.broadcast('config_updated', {saved: true});
        return sendJson(res, 200, { ok: true, config: updated, onboardingTriggered:started.onboardingTriggered });
      }

      if (req.method === 'POST' && pathname === '/api/listening-event') {
        const event = state.recordListeningEvent(await readJsonBody(req));
        return sendJson(res, event ? 200 : 400, {ok: Boolean(event)});
      }

      // 收藏必须绑定当前曲目和播放版本，避免切歌时收藏错歌。
      if (req.method === 'POST' && pathname === '/api/track/like') {
        const body = await readJsonBody(req);
        const track = state.getNowPlaying();
        if (!track || body.trackId !== track.id || body.playbackRevision !== state.getPlaybackRevision()) {
          return sendJson(res, 409, {ok: false, error: '歌曲已切换，请收藏当前歌曲'});
        }
        state.likeTrack(track);
        const nowPlaying = state.getNowPlaying();
        streamHub.broadcast('memory_updated',{revision:state.getMemoryRevision()});
        streamHub.broadcast('now_playing', {nowPlaying, ...state.getQueueSnapshot(), playbackRevision: state.getPlaybackRevision()});
        return sendJson(res, 200, {ok: true, nowPlaying});
      }

      // 偏好设置更新
      if (req.method === 'POST' && pathname === '/api/prefs') {
        const body = await readJsonBody(req);
        const patch = {};
        if (Number.isFinite(body.volume)) patch.volume = Math.max(0, Math.min(1, body.volume));
        if (Number.isFinite(body.ttsVolume)) patch.ttsVolume = Math.round(Math.max(0, Math.min(3, body.ttsVolume))*100)/100;
        for (const key of ['quietRadio', 'playbackPaused', 'autoDj', 'upnpEnabled']) if (typeof body[key] === 'boolean') patch[key] = body[key];
        if (Object.hasOwn(body, 'userPersona')) {
          if (typeof body.userPersona !== 'string' || Array.from(body.userPersona.trim()).length > 4000) return sendJson(res, 400, {ok:false,error:'人格设定必须是最多 4000 字的文本'});
          patch.userPersona = body.userPersona;
        }
        const prefs = state.updatePrefs(patch);
        streamHub.broadcast('prefs_updated', {prefs});
        return sendJson(res, 200, { ok: true, prefs });
      }

      // TTS 音频缓存：/tts/<hash>.mp3
      if (req.method === 'GET' && pathname.startsWith('/tts/')) {
        const safeName = path.basename(pathname);
        ttsCache().pin(safeName);
        const ttsPath = path.join(config.paths.ttsCacheDir, safeName);
        if (serveStaticFile(res, ttsPath)) return;
        return sendJson(res, 404, { ok: false, error: 'TTS audio not found' });
      }

      // PWA 静态文件托管
      const relPath = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
      const staticPath = path.resolve(config.paths.pwaDir, relPath);
      if (staticPath.startsWith(config.paths.pwaDir + path.sep) && serveStaticFile(res, staticPath)) {
        return;
      }

      return sendJson(res, 404, { ok: false, error: 'Not Found' });
    } catch (err) {
      console.error('[server] 请求处理异常:', err);
      return sendJson(res, Number.isInteger(err.status)&&err.status>=400&&err.status<600?err.status:500, { ok: false, error: err.message, field: err.field });
    }
  });

  server.once('close',stopContextRefresh);
  // 6. WS /stream
  server.on('upgrade', (req, socket) => {
    if(authToken && req.headers['x-claudio-token']!==authToken){socket.destroy();return}
    if(req.headers.origin && req.headers.origin!==`http://${req.headers.host}`){socket.destroy();return}
    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    if (url.pathname === '/stream') {
      streamHub.handleUpgrade(req, socket);
    } else {
      socket.destroy();
    }
  });

  if(manageStorage){server.once('listening',()=>{storage.maintain();maintenance=setInterval(()=>storage.maintain(),600000);maintenance.unref()});server.once('close',()=>clearInterval(maintenance))}
  return server;
}

const isDirectRun =
  Boolean(process.argv[1]) &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isDirectRun) {
  const server = createServer({manageStorage:true});
  startScheduler();
  server.listen(config.port, config.host, () => {
    console.log(`[Claudio] 个人情感 AI 电台已启动 -> http://${config.host}:${config.port}`);
    console.log(`[Claudio] 大脑模型: ${config.deepseek.model} | ${isAiConfigured(config.deepseek) ? '已配置' : '未配置 AI 渠道'}`);
    console.log('[Claudio] 音乐音源: 仅网易云音乐 · 统一工具层');
    console.log(`[Claudio] 打开浏览器进入「设置」即可填入 API 密钥并保存生效。`);
  });
}
