import crypto from 'node:crypto';

export const MEMORY_LABELS = {nickname:'称呼',routine:'习惯作息',hobby:'兴趣爱好',music_like:'音乐喜好',music_dislike:'音乐雷区',companion:'陪伴方式',emotion:'近期情绪',legacy:'待整理旧偏好',liked_track:'喜欢的歌曲'};
const categories = new Set(Object.keys(MEMORY_LABELS).filter(key=>!['legacy','liked_track'].includes(key)));
export const memoryKey = value => String(value||'').normalize('NFKC').toLocaleLowerCase().replace(/[\s\p{P}\p{S}]/gu,'');
export const legacyMemoryId = (type,value) => type+':'+crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
export const emptyPersonalMemory = () => ({version:1,revision:0,epoch:0,profileImported:false,profileManaged:false,items:[],excludedMessageIds:[]});

export function normalizeFact(raw,{now=Date.now()}={}) {
  if(!raw || !categories.has(raw.category) || typeof raw.value!=='string' || typeof raw.subject!=='string')return null;
  const value=raw.value.trim().slice(0,240),subject=raw.subject.trim().slice(0,80);
  if(!value || !subject || !Number.isFinite(raw.confidence) || raw.confidence<0.8)return null;
  return {category:raw.category,subject:raw.category==='nickname'?'称呼':raw.category==='emotion'?'当前情绪':subject,value,
    supersedes:Array.isArray(raw.supersedes)?raw.supersedes.filter(id=>typeof id==='string').slice(0,5):[],
    confidence:Math.min(1,raw.confidence),evidence:String(raw.evidence||'').trim().slice(0,500),
    expiresAt:raw.category==='emotion'?new Date(now+24*3600000).toISOString():null};
}

/** Only a verbatim span of THIS user's message can support an automatic fact. */
export function validateExtraction(result,userText) {
  if(!result || !Array.isArray(result.facts))throw new Error('记忆整理返回格式无效');
  const text=memoryKey(userText);
  return result.facts.slice(0,10).map(raw=>normalizeFact(raw)).filter(fact=>fact && memoryKey(fact.evidence).length>=2 && text.includes(memoryKey(fact.evidence)));
}

export function factsFromProfile(profile={}) {
  const facts=[],add=(category,subject,value)=>{if(typeof value==='string'&&value.trim())facts.push({category,subject,value,confidence:1,evidence:''})};
  add('nickname','称呼',profile.nickname);add('companion','陪伴方式',profile.companion_style);
  for(const [field,category,prefix] of [['routines','routine','作息'],['hobbies','hobby','爱好'],['favorite_artists','music_like','歌手'],['favorite_genres','music_like','曲风'],['favorite_languages','music_like','语种'],['favorite_moods','music_like','氛围'],['dislikes','music_dislike','雷区']]){
    for(const value of Array.isArray(profile[field])?profile[field]:[])add(category,prefix+'：'+value,value);
  }
  return facts;
}

export function memoryMatches(item,query) {
  return !query || JSON.stringify([item.subject,item.value,MEMORY_LABELS[item.category]]).toLocaleLowerCase().includes(query.toLocaleLowerCase());
}
