// A closed action vocabulary is the boundary between model prose and the player.
export const MUSIC_ACTIONS = new Set(['play_after_tts', 'play_now', 'enqueue', 'next']);
const INTENTS = new Set(['chat_only', 'mood_curate', 'direct_play', 'playback_control', 'memory_update', 'mixed']);
const ACTIONS = new Set([...MUSIC_ACTIONS, 'pause', 'resume', 'volume', 'like_current', 'remember_taste', 'set_quiet_mode']);
// Legacy metadata only; no built-in emotional personality or speech tiers.
const LEGACY_DEPTHS = new Set(['L0', 'L1', 'L2', 'L3']);
const text = (value, limit = 200) => typeof value === 'string' ? value.trim().slice(0, limit) : '';
export function speechText(value, limit = 600) {
  const cleaned = text(value, 4000).replace(/https?:\/\/\S+/g, '').replace(/[*#`]/g, '')
    .replace(/\[[^\]]*\]\([^)]*\)/g, '').replace(/[\p{Extended_Pictographic}\uFE0F]/gu, '')
    .replace(/\([^)]*\)|（[^）]*）/g, '').trim();
  const chars = Array.from(cleaned);
  if (chars.length <= limit) return cleaned;
  const prefix = chars.slice(0, limit).join('');
  // Keep a complete sentence when possible; never split a Unicode code point.
  const sentence = prefix.match(/^[\s\S]*[。！？!?]/u)?.[0];
  return sentence?.trim() || chars.slice(0, limit - 1).join('').replace(/[，,、；;：:\s]+$/u, '') + '。';
}

function normalizeAction(item) {
  if (!item || !ACTIONS.has(item.type)) return null;
  const input = item.payload || {};
  if (item.type === 'volume') {
    if (Number.isFinite(input.level) && input.level >= 0 && input.level <= 1) return {type: item.type, payload: {level: input.level}};
    if (Number.isFinite(input.value) && input.value >= 0 && input.value <= 100) return {type: item.type, payload: {level: input.value / 100}};
    if (Number.isFinite(input.delta) && Math.abs(input.delta) <= 1) return {type: item.type, payload: {delta: input.delta}};
    return null;
  }
  if (item.type === 'set_quiet_mode') return typeof input.enabled === 'boolean' ? {type: item.type, payload: {enabled: input.enabled}} : null;
  if (item.type === 'like_current') return {type: item.type, payload: {target: input.target === 'previous' ? 'previous' : 'current'}};
  return {type: item.type, payload: {}};
}
// Semantic evidence is preserved independently from actions. Only the planner
// may turn it into a command after user constraints have been checked.
export function normalizeMusicRequest(value) {
  if (value == null) return null;
  const clarify = question => ({kind:'clarify', question:text(question,160)||'你想听哪首歌、哪位歌手，或什么风格？', confidence:0});
  if (!value || typeof value !== 'object' || Array.isArray(value)) return clarify();
  if (value.kind === 'none') return {kind:'none'};
  if (!['track','artist','discovery','clarify'].includes(value.kind)) return clarify(value.question);
  const confidence = Number.isFinite(value.confidence) ? Math.max(0,Math.min(1,value.confidence)) : 0;
  if (value.kind === 'clarify' || confidence < 0.75) return clarify(value.question);
  const list = (items, limit=8) => Array.isArray(items) ? [...new Set(items.map(v=>text(v,120)).filter(Boolean))].slice(0,limit) : [];
  const request = {kind:value.kind, confidence,
    operation:['replace','enqueue','play_now'].includes(value.operation)?value.operation:'replace',
    title:text(value.title,160), artist:text(value.artist,120), query:text(value.query,200),
    queries:list(value.queries,4), limit:Math.max(1,Math.min(10,Math.trunc(Number(value.limit)|| (value.kind==='track'?1:3)))),
    label:text(value.label,100), exclude_artists:list(value.exclude_artists), exclude_titles:list(value.exclude_titles)};
  if (request.kind === 'track' && !request.title && !request.query) return clarify(value.question);
  if (request.kind === 'artist' && !request.artist) return clarify(value.question);
  return request;
}
export function normalizeDecision(input = {}) {
  const depthLevel = typeof input.depth_level === 'string' && LEGACY_DEPTHS.has(input.depth_level) ? input.depth_level : 'L1';
  const play = Array.isArray(input.play) ? input.play.slice(0, 6).filter(t => t && typeof t === 'object').map(t => ({
    id: text(t.id), query: text(t.query), title: text(t.title), artist: text(t.artist),
  })).filter(t => t.id || t.query || t.title) : [];
  // Old compatible gateways may still return the old shape. An explicitly
  // declared new intent/actions never gets guessed from play[].
  const legacy = !Object.hasOwn(input, 'intent') && !Object.hasOwn(input, 'actions');
  const intent = INTENTS.has(input.intent) ? input.intent : legacy && play.length ? 'mood_curate' : 'chat_only';
  let actions = legacy && play.length ? [{type: 'play_after_tts', payload: {}}]
    : Array.isArray(input.actions) ? input.actions.slice(0, 8).map(normalizeAction).filter(Boolean) : [];
  if (intent === 'chat_only') actions = [];
  if (intent === 'memory_update') actions = actions.filter(a => ['like_current', 'remember_taste'].includes(a.type));
  // Only one transport choice per decision; no pause followed by resume/next.
  let transport = false;
  actions = actions.filter(a => {
    if (!['pause', 'resume', 'play_after_tts', 'play_now', 'next'].includes(a.type)) return true;
    if (transport) return false;
    transport = true; return true;
  });
  const emotion = input.emotion || {};
  return {
    depth_level: depthLevel,
    intent,
    music_request: normalizeMusicRequest(input.music_request),
    emotion: {
      valence: ['low', 'neutral', 'warm', 'high'].includes(emotion.valence) ? emotion.valence : 'neutral',
      energy: ['calm', 'steady', 'restless'].includes(emotion.energy) ? emotion.energy : 'steady',
      label: text(emotion.label, 24),
    },
    say: speechText(input.say), actions,
    play: actions.some(a => MUSIC_ACTIONS.has(a.type)) ? play : [],
    reason: text(input.reason, 300) || 'agent_decision',
    segue: ['switch_after_tts', 'outro_talkover', 'talkover', 'none'].includes(input.segue) ? input.segue : 'talkover',
  };
}
export function keepCurrentMusic(input = '') {
  // Scope a negative to its clause, not the whole message. A later explicit
  // replacement ("不要A，换成B") is not a request to keep A playing.
  const masked = String(input).replace(/《[^》]*》|[“"][^”"]*[”"]/g,'曲目');
  const clauses=masked.split(/[，,。；;！？!?\n]+|但是|不过|而是/);
  let keep=false;
  for (const clause of clauses) {
    if (/(?:只想|就想|只|就)(?:跟你|和你)?(?:聊|说说话)|陪我聊/.test(clause)) {keep=true;continue;}
    if (/(?:先别|不要|别|不想|不需要|不用|暂时不|先不)(?:再|给我|帮我|现在|继续)*(?:换|切|放|播放|播(?!报)|听|推荐|来|点播|点歌)/.test(clause)) {keep=true;continue;}
    if (/^(?:\s*(?:我|你|请你|请|帮我|给我|那就|还是|现在|这次|先))*\s*(?:想听|要听|放|播放|换成|改成|换|切换|来点|推荐|点播|搜)/.test(clause)) keep=false;
  }
  return keep;
}
export function guardDecision(decision, input = '', triggerSource = 'api/chat', {allowEnqueue=false} = {}) {
  const result = normalizeDecision(decision);
  if (keepCurrentMusic(input) && triggerSource === 'api/chat') {
    const enqueueAllowed=allowEnqueue && !/(?:只想|只|就)(?:跟你|和你)?聊|陪我聊|(?:不要|别|不用)[^，,。；;\n]{0,6}(?:队列|待播|排队|入队)/.test(input);
    result.actions = result.actions.filter(a => (!MUSIC_ACTIONS.has(a.type) && a.type !== 'resume') || (a.type==='enqueue' && enqueueAllowed));
    if (!result.actions.some(a=>a.type==='enqueue')) {result.play = [];result.music_request=null;}
    if (!result.actions.length) result.intent = 'chat_only';
    // Do not read a model's contradictory song introduction aloud.
    if (!result.actions.some(a=>MUSIC_ACTIONS.has(a.type)) && /(?:给你|为你|接下来|换上|换成|播放|来一首|放一首)/.test(result.say)) result.say = '不换歌，就让这首继续。你想说什么，我听着。';
  }
  if (/(?:不要|别|不用|不想)(?:再|给我|帮我)?(?:加|加入|放进|添加|排入)[^，,。；;\n]{0,8}(?:队列|待播)|(?:不要|别|不用)(?:排队|入队)/.test(input)) result.actions=result.actions.filter(a=>a.type!=='enqueue');
  if (/(?:不要|别|不用|不想)[^，,。；;\n]{0,6}(?:下一首|下一曲)/.test(input)) result.actions=result.actions.filter(a=>a.type!=='next');
  if (/(?:不要|别|不用|不想)(?:再)?暂停/.test(input)) result.actions = result.actions.filter(a => a.type !== 'pause');
  if (/(?:不要|别|不用)(?:再)?(?:继续|恢复)(?:播放)?/.test(input)) result.actions = result.actions.filter(a => a.type !== 'resume');
  return result;
}
export function parseFastCommand(input = '') {
  const value = input.trim().replace(/[。！!？?]+$/, '').toLowerCase();
  if (/^(?:\/next|下一首|切歌|next|skip)$/.test(value)) return {type: 'next', payload: {}};
  if (/^(?:\/pause|暂停|暂停播放)$/.test(value)) return {type: 'pause', payload: {}};
  if (/^(?:\/resume|\/play|继续|继续播放|恢复播放)$/.test(value)) return {type: 'resume', payload: {}};
  if (/^(?:\/quiet|安静听歌|别说话了[，, ]*(?:纯放歌|放歌就行)?|只放歌(?:不要|别)说话)$/.test(value)) return {type: 'set_quiet_mode', payload: {enabled: true}};
  if (/^(?:\/talk|取消安静模式|退出安静模式|恢复播报)$/.test(value)) return {type: 'set_quiet_mode', payload: {enabled: false}};
  const volume = value.match(/^\/vol(?:ume)?\s+(\d{1,3})$/) || value.match(/^(?:音量|声音)(?:设为|调到|调为|设置为)?\s*(\d{1,3})\s*[%％]?$/);
  if (volume && Number(volume[1]) <= 100) return {type: 'volume', payload: {level: Number(volume[1]) / 100}};
  return null;
}
