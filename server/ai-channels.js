export const OFFICIAL_API_BASE = 'https://api.deepseek.com';
export const OFFICIAL_MODEL = 'deepseek-flash';
const channels = new Set(['official', 'custom']);

function invalid(message, field) {
  const error = new Error(message);
  error.status = 400;
  error.field = field;
  return error;
}
function clean(value, field) {
  const text = String(value ?? '').trim();
  if (/[\r\n\0]/.test(text)) throw invalid('配置不能包含换行或控制字符', field);
  return text;
}
export function normalizeApiBase(value) {
  const text = clean(value, 'deepseek.apiBase');
  if (!text) return '';
  let url;
  try { url = new URL(text); } catch { throw invalid('请输入完整的接口地址，例如 https://example.com/v1', 'deepseek.apiBase'); }
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw invalid('接口地址仅支持 HTTP/HTTPS，不能包含账号、查询参数或片段', 'deepseek.apiBase');
  }
  url.pathname = url.pathname.replace(/\/+$/, '').replace(/\/chat\/completions$/i, '');
  return url.href.replace(/\/+$/, '');
}
export function chatCompletionsUrl(base) { return normalizeApiBase(base) + '/chat/completions'; }
function isOfficial(base) {
  try { return new URL(base).origin === OFFICIAL_API_BASE; } catch { return false; }
}
export function createAiSettings(env = {}) {
  const legacyBase = env.DEEPSEEK_API_BASE || OFFICIAL_API_BASE;
  const channel = channels.has(env.DEEPSEEK_CHANNEL) ? env.DEEPSEEK_CHANNEL : isOfficial(legacyBase) ? 'official' : 'custom';
  const legacy = prefix => env[prefix] ?? '';
  const profiles = {
    official: {
      apiKey: env.DEEPSEEK_OFFICIAL_API_KEY ?? (channel === 'official' ? legacy('DEEPSEEK_API_KEY') : ''),
      apiBase: OFFICIAL_API_BASE,
      model: env.DEEPSEEK_OFFICIAL_MODEL || (channel === 'official' ? env.DEEPSEEK_MODEL : '') || OFFICIAL_MODEL,
    },
    custom: {
      apiKey: env.DEEPSEEK_CUSTOM_API_KEY ?? (channel === 'custom' ? legacy('DEEPSEEK_API_KEY') : ''),
      apiBase: env.DEEPSEEK_CUSTOM_API_BASE || (channel === 'custom' ? legacyBase : ''),
      model: env.DEEPSEEK_CUSTOM_MODEL || (channel === 'custom' ? env.DEEPSEEK_MODEL || '' : ''),
    },
  };
  return {channel, profiles, ...profiles[channel], timeoutMs: Number(env.DEEPSEEK_TIMEOUT_MS || 45000)};
}
export function applyAiPatch(current, patch = {}) {
  const channel = patch.channel ?? current.channel ?? 'official';
  if (!channels.has(channel)) throw invalid('不支持的 AI 渠道', 'deepseek.channel');
  const profiles = structuredClone(current.profiles || createAiSettings().profiles);
  const active = current.channel || 'official';
  profiles[active] = {...profiles[active], apiKey: current.apiKey, apiBase: current.apiBase, model: current.model};
  const update = (name, input = {}) => {
    const target = {...profiles[name]};
    if (input.apiKey !== undefined && String(input.apiKey).trim()) target.apiKey = clean(input.apiKey, 'deepseek.apiKey');
    if (input.model !== undefined) target.model = clean(input.model, 'deepseek.model');
    if (name === 'official') { target.apiBase = OFFICIAL_API_BASE; target.model ||= OFFICIAL_MODEL; }
    else if (input.apiBase !== undefined) target.apiBase = normalizeApiBase(input.apiBase);
    profiles[name] = target;
  };
  for (const name of channels) if (patch.profiles?.[name]) update(name, patch.profiles[name]);
  update(channel, patch);
  if (channel === 'custom') {
    profiles.custom.apiBase = normalizeApiBase(profiles.custom.apiBase);
    if (!profiles.custom.apiBase) throw invalid('请填写自定义渠道的接口地址', 'deepseek.apiBase');
    if (!profiles.custom.model) throw invalid('请填写自定义渠道的模型 ID', 'deepseek.model');
  }
  return {...current, channel, profiles, ...profiles[channel]};
}
export function isAiConfigured(settings) {
  return settings.channel === 'custom'
    ? Boolean(settings.apiBase && settings.model)
    : Boolean(settings.apiKey);
}
export function publicAiSettings(current, mask) {
  const profiles = structuredClone(current.profiles);
  profiles[current.channel] = {...profiles[current.channel], apiKey: current.apiKey, apiBase: current.apiBase, model: current.model};
  const view = (profile, channel) => ({configured: isAiConfigured({...profile, channel}), hasApiKey: Boolean(profile.apiKey), maskedKey: mask(profile.apiKey), apiBase: profile.apiBase, model: profile.model});
  return {channel: current.channel, ...view(current, current.channel), profiles: Object.fromEntries(Object.entries(profiles).map(([key, value]) => [key, view(value, key)]))};
}
export function aiEnvLines(current) {
  const profiles = structuredClone(current.profiles);
  profiles[current.channel] = {...profiles[current.channel], apiKey: current.apiKey, apiBase: current.apiBase, model: current.model};
  return [
    `DEEPSEEK_CHANNEL=${current.channel}`,
    `DEEPSEEK_OFFICIAL_API_KEY=${profiles.official.apiKey}`,
    `DEEPSEEK_OFFICIAL_MODEL=${profiles.official.model}`,
    `DEEPSEEK_CUSTOM_API_KEY=${profiles.custom.apiKey}`,
    `DEEPSEEK_CUSTOM_API_BASE=${profiles.custom.apiBase}`,
    `DEEPSEEK_CUSTOM_MODEL=${profiles.custom.model}`,
    `DEEPSEEK_TIMEOUT_MS=${current.timeoutMs}`,
  ];
}
