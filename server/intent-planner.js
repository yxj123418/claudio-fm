import {normalizeDecision,guardDecision,keepCurrentMusic,MUSIC_ACTIONS} from './agent-protocol.js';
import {parseMusicRequest,parseCurationRequest} from './music-intent.js';

// Local recognizers are latency/offline hints, not the boundary of what the
// assistant can understand. All recognized requests share this execution plan.
export function inspectIntent(input, triggerSource='api/chat') {
  if(triggerSource!=='api/chat')return {direct:null,curation:null};
  return {direct:parseMusicRequest(input),curation:parseCurationRequest(input)};
}
function fromHints(hints) {
  if(hints.direct)return {kind:'track',operation:'replace',confidence:1,limit:1,...hints.direct};
  if(hints.curation)return {kind:hints.curation.artist?'artist':'discovery',operation:'replace',confidence:1,limit:2,...hints.curation};
  return null;
}
export function planAgentIntent(raw, input='', {triggerSource='api/chat',hints=inspectIntent(input,triggerSource)}={}) {
  let decision=normalizeDecision(raw);
  const semantic=decision.music_request;
  // An explicitly named recording is stronger evidence than an LLM's guess.
  const exactQuoted=hints.direct && /《|[“"]/.test(input);
  let request=exactQuoted?fromHints(hints):semantic?.kind==='none'?null:semantic||fromHints(hints);
  if(!request && !semantic && decision.intent==='direct_play' && decision.actions.some(a=>MUSIC_ACTIONS.has(a.type)&&a.type!=='next') && !decision.play.length) {
    request={kind:'clarify',question:'你想听哪首歌或哪位歌手？',confidence:0};
  }
  let source=exactQuoted?'explicit':semantic && semantic.kind!=='none'?'semantic':request?'local_hint':'model_actions';
  if (semantic?.kind==='none' && !exactQuoted) {
    decision.actions=decision.actions.filter(a=>!MUSIC_ACTIONS.has(a.type)||(a.type==='next'&&triggerSource==='api/chat'));
    decision.play=[];source='semantic';
  }
  if (request?.kind==='clarify') {
    decision.actions=decision.actions.filter(a=>!MUSIC_ACTIONS.has(a.type)&&!['pause','resume'].includes(a.type));
    decision.play=[];decision.say=request.question;decision.reason='intent_clarification';
    if(!decision.actions.length)decision.intent='chat_only';
  } else if (request) {
    if(triggerSource==='prefetch:auto-next')request={...request,operation:'enqueue'};
    const kind=request.kind;
    const action=request.operation==='enqueue'?'enqueue':request.operation==='play_now'?'play_now':'play_after_tts';
    decision.actions=decision.actions.filter(a=>!MUSIC_ACTIONS.has(a.type)&&(action==='enqueue'||!['pause','resume'].includes(a.type)));
    decision.actions.push({type:action,payload:{}});
    decision.intent=decision.actions.length>1?'mixed':kind==='track'?'direct_play':'mood_curate';
    if(kind==='track') {
      decision.play=[{title:request.title||'',artist:request.artist||'',query:[request.title,request.artist].filter(Boolean).join(' ')||request.query}];
    }
    decision.reason='intent_'+source+'_'+kind;
  }
  decision=guardDecision(decision,input,triggerSource,{allowEnqueue:request?.operation==='enqueue'});
  const musicAction=decision.actions.find(a=>MUSIC_ACTIONS.has(a.type));
  if(request?.kind!=='clarify' && !musicAction){request=null;source=keepCurrentMusic(input)?'user_guard':source;}
  const curationRequest=request && ['artist','discovery'].includes(request.kind) ? {
    artist:request.kind==='artist'?request.artist:'',limit:request.limit||2,
    scene:request.scene||'',label:request.label||request.artist||request.queries?.join(' / ')||'偏好',
    queries:request.queries||[],exclude_artists:request.exclude_artists||[],exclude_titles:request.exclude_titles||[],
  } : null;
  return {decision,musicRequest:request,curationRequest,intentPlan:{source,kind:request?.kind||decision.intent,operation:musicAction?.type||null}};
}
