import {normalizeSpeechProxy} from './speech-transport.js';
import {normalizeFishModel} from './fish-model.js';
import {bundledMusicStatus} from './ncm-service.js';
import {createAiSettings, applyAiPatch, publicAiSettings, aiEnvLines} from './ai-channels.js';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const ROOT_DIR = path.resolve(__dirname, '..');
const DATA_DIR = path.resolve(process.env.CLAUDIO_DATA_DIR || ROOT_DIR);
export const ENV_PATH = process.env.CLAUDIO_ENV_PATH || path.join(DATA_DIR, '.env');

function loadDotEnv(envPath) {
  if (!fs.existsSync(envPath)) return;
  const content = fs.readFileSync(envPath, 'utf8');
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIndex = line.indexOf('=');
    if (eqIndex <= 0) continue;
    const key = line.slice(0, eqIndex).trim();
    const val = line.slice(eqIndex + 1).trim().replace(/^['"]|['"]$/g, '');
    if (!(key in process.env)) {
      process.env[key] = val;
    }
  }
}

loadDotEnv(ENV_PATH);

export const config = {
  port: Number(process.env.PORT || 8080),
  host: process.env.HOST || '127.0.0.1',

  deepseek: createAiSettings(process.env),

  music: {
    provider: 'netease',
  },

  ncm: {
    apiBase: (process.env.NCM_API_BASE || '').replace(/\/$/, ''),
    cookie: process.env.NCM_COOKIE || '',
  },

  fish: {
    apiKey: process.env.FISH_API_KEY || '',
    referenceId: process.env.FISH_REFERENCE_ID || '',
    model: normalizeFishModel(process.env.FISH_MODEL),
    apiBase: (process.env.FISH_API_BASE || 'https://api.fish.audio').replace(/\/$/, ''),
    proxyUrl: normalizeSpeechProxy(process.env.FISH_PROXY_URL),
    localFallback: process.env.FISH_LOCAL_FALLBACK === 'true',
  },

  feishu: {
    appId: process.env.FEISHU_APP_ID || '',
    appSecret: process.env.FEISHU_APP_SECRET || '',
    calendarId: process.env.FEISHU_CALENDAR_ID || 'primary',
  },

  weather: {
    apiKey: process.env.OPENWEATHER_API_KEY || '',
    city: process.env.WEATHER_CITY || 'Shanghai',
    units: process.env.WEATHER_UNITS || 'metric',
  },

  upnp: {
    enabled: process.env.UPNP_ENABLED === 'true',
    avTransportUrl: process.env.UPNP_AVTRANSPORT_URL || '',
    deviceName: process.env.UPNP_DEVICE_NAME || 'Naim',
  },

  paths: {
    dataDir: DATA_DIR,
    userDir: path.join(DATA_DIR, 'user'),
    musicDir: path.resolve(process.env.CLAUDIO_MUSIC_DIR || path.join(DATA_DIR, 'music')),
    promptsDir: path.join(ROOT_DIR, 'prompts'),
    pwaDir: path.join(ROOT_DIR, 'pwa'),
    stateDbPath: path.resolve(DATA_DIR, process.env.STATE_DB_PATH || './db/state.json'),
    ttsCacheDir: path.resolve(DATA_DIR, process.env.TTS_CACHE_DIR || './cache/tts'),
  },
};

function maskSecret(val) {
  if (!val) return '';
  if (val.length <= 8) return '****';
  return `${val.slice(0, 4)}****${val.slice(-4)}`;
}

/**
 * 返回给前端 Settings 面板展示的安全配置视图（密钥仅展示脱敏状态）
 */
export function getPublicConfig() {
  return {
    deepseek: publicAiSettings(config.deepseek, maskSecret),
    fish: {
      configured: Boolean(config.fish.apiKey),
      maskedKey: maskSecret(config.fish.apiKey),
      referenceId: config.fish.referenceId,
      model: config.fish.model,
      apiBase: config.fish.apiBase,
      proxyUrl: config.fish.proxyUrl,
      localFallback: config.fish.localFallback,
    },
    music: { provider: config.music.provider },
    speech: {localRecognition:process.platform==='win32'},
    ncm: {
      configured: bundledMusicStatus().bundled,
      ...bundledMusicStatus(),
      apiBase: '',
      hasCookie: Boolean(config.ncm.cookie),
    },
    feishu: {
      configured: Boolean(config.feishu.appId && config.feishu.appSecret),
      appId: config.feishu.appId,
      maskedSecret: maskSecret(config.feishu.appSecret),
      calendarId: config.feishu.calendarId,
    },
    weather: {
      configured: Boolean(config.weather.apiKey),
      maskedKey: maskSecret(config.weather.apiKey),
      city: config.weather.city,
      units: config.weather.units,
    },
    upnp: {
      enabled: config.upnp.enabled,
      avTransportUrl: config.upnp.avTransportUrl,
      deviceName: config.upnp.deviceName,
    },
  };
}

/**
 * 支持在浏览器 Settings 面板保存配置后，热更新内存 config 并持久化到项目根目录 .env
 */
export function updateRuntimeConfig(patch = {}) {
  // Validate routing before changing any credentials or persisting settings.
  let speechProxy = config.fish.proxyUrl;
  if (patch.fish?.proxyUrl !== undefined) {
    try { speechProxy = normalizeSpeechProxy(patch.fish.proxyUrl); }
    catch (error) { error.status = 400; error.field = 'fish.proxyUrl'; throw error; }
  }
  if (patch.fish?.localFallback !== undefined && typeof patch.fish.localFallback !== 'boolean') {
    throw Object.assign(new Error('本机语音回退必须为布尔值'), {status: 400, field: 'fish.localFallback'});
  }

  if (patch.deepseek) config.deepseek = applyAiPatch(config.deepseek, patch.deepseek);

  if (patch.fish) {
    config.fish.proxyUrl=speechProxy;
    if(patch.fish.localFallback!==undefined)config.fish.localFallback=patch.fish.localFallback;
    if (patch.fish.apiKey) config.fish.apiKey = String(patch.fish.apiKey).trim();
    if (patch.fish.referenceId !== undefined) config.fish.referenceId = String(patch.fish.referenceId).trim();
    if (patch.fish.model !== undefined) config.fish.model = normalizeFishModel(patch.fish.model);
    if (patch.fish.apiBase) config.fish.apiBase = String(patch.fish.apiBase).trim().replace(/\/$/, '');
  }

  if (patch.music) config.music.provider = 'netease';

  if (patch.ncm) {
    if (patch.ncm.apiBase) config.ncm.apiBase = String(patch.ncm.apiBase).trim().replace(/\/$/, '');
    if (patch.ncm.cookie) config.ncm.cookie = String(patch.ncm.cookie).trim();
  }

  if (patch.feishu) {
    if (patch.feishu.appId !== undefined) config.feishu.appId = String(patch.feishu.appId).trim();
    if (patch.feishu.appSecret) config.feishu.appSecret = String(patch.feishu.appSecret).trim();
    if (patch.feishu.calendarId) config.feishu.calendarId = String(patch.feishu.calendarId).trim();
  }

  if (patch.weather) {
    if (patch.weather.apiKey) config.weather.apiKey = String(patch.weather.apiKey).trim();
    if (patch.weather.city) config.weather.city = String(patch.weather.city).trim();
  }

  if (patch.upnp) {
    if (typeof patch.upnp.enabled === 'boolean') config.upnp.enabled = patch.upnp.enabled;
    if (patch.upnp.avTransportUrl !== undefined) config.upnp.avTransportUrl = String(patch.upnp.avTransportUrl).trim();
    if (patch.upnp.deviceName) config.upnp.deviceName = String(patch.upnp.deviceName).trim();
  }

  persistDotEnv();
  return getPublicConfig();
}

function persistDotEnv() {
  const lines = [
    '# 由 Claudio Settings 面板自动写入（请勿提交到公开仓库）',
    `PORT=${config.port}`,
    `HOST=${config.host}`,
    '',
    ...aiEnvLines(config.deepseek),
    '',
    `FISH_API_KEY=${config.fish.apiKey}`,
    `FISH_REFERENCE_ID=${config.fish.referenceId}`,
    `FISH_MODEL=${config.fish.model}`,
    `FISH_API_BASE=${config.fish.apiBase}`,
    `FISH_PROXY_URL=${config.fish.proxyUrl}`,
    `FISH_LOCAL_FALLBACK=${config.fish.localFallback}`,
    '',
    'MUSIC_SOURCE_VERSION=2',
    `MUSIC_PROVIDER=${config.music.provider}`,
    `NCM_API_BASE=${config.ncm.apiBase}`,
    `NCM_COOKIE=${config.ncm.cookie}`,
    '',
    `FEISHU_APP_ID=${config.feishu.appId}`,
    `FEISHU_APP_SECRET=${config.feishu.appSecret}`,
    `FEISHU_CALENDAR_ID=${config.feishu.calendarId}`,
    '',
    `OPENWEATHER_API_KEY=${config.weather.apiKey}`,
    `WEATHER_CITY=${config.weather.city}`,
    `WEATHER_UNITS=${config.weather.units}`,
    '',
    `UPNP_ENABLED=${config.upnp.enabled ? 'true' : 'false'}`,
    `UPNP_AVTRANSPORT_URL=${config.upnp.avTransportUrl}`,
    `UPNP_DEVICE_NAME=${config.upnp.deviceName}`,
    '',
    `STATE_DB_PATH=${process.env.STATE_DB_PATH || './db/state.json'}`,
    `TTS_CACHE_DIR=${process.env.TTS_CACHE_DIR || './cache/tts'}`,
    '',
  ];
  fs.writeFileSync(ENV_PATH, lines.join('\n'), 'utf8');
}
