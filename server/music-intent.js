import {config} from './config.js';
import {keepCurrentMusic} from './agent-protocol.js';
export function parseMusicRequest(input=''){
  const text=String(input).trim().replace(/[。！？!?]+$/g,'').trim();
  if(/^(?:(?:我|你|请|现在|今天|今晚|这次|先|暂时)[，,\s]*)*(?:不要|别|不想|不需要|不用|不听)/.test(text))return null;
  if(/^(?:听我说|听起来|听说|我想听你说|听听你的想法)/.test(text))return null;
  const match=text.match(/^\/play\s+(.+)$/i)
    ||text.match(/^(?:(?:请你|请|麻烦你|麻烦|帮我|给我|现在|今晚)[，,\s]*)*(?:来一?首|搜索(?:并播放)?|搜(?:一下)?|播放|放(?:一首|首|一下)?|点播|点歌)\s*(.+)$/)
    ||text.match(/^(?:我(?:现在|今天|今晚)?(?:想(?:要|再)?|要)|想(?:再)?|让我|能不能让我|可以让我)?听(?:听|一首|一下)?\s*(.+)$/);
  if(!match || keepCurrentMusic(text) || parseCurationRequest(text))return null;
  let query=match[1].trim().replace(/(?:好吗|好不好|可以吗|行吗|吧|啊|呀|呗|啦)+$/,'').trim();
  if(!query||query.length>160)return null;
  if (/[，,；;]|顺便|然后|不过|但我|并且|记住|收藏|安静的|爵士|轻音乐|纯音乐|适合|放空|专注|助眠|放松/.test(query)) return null;
  if(/^(?:点|些|一些|一首)?(?:舒缓|温柔|开心|伤感|好听|适合|能让|让我)/.test(query))return null;
  const quoted=query.match(/《([^》]+)》|[“"]([^”"]+)[”"]/);
  if(quoted){
    const title=(quoted[1]||quoted[2]).trim(),before=query.slice(0,quoted.index).trim(),after=query.slice(quoted.index+quoted[0].length).trim();
    const artist=before.endsWith('的')?before.slice(0,-1).trim():after&&!/^(?:这|那|原|一)/.test(after)?after:undefined;
    return {query:[title,artist].filter(Boolean).join(' '),title,...artist?{artist}:{}};
  }
  const broad=/^(?:轻音乐|纯音乐|爵士|钢琴|古典|安静|助眠|放松|lo[ -]?fi|acoustic|jazz|piano|ambient|chill|classical|rock|pop)$/i;
  if(broad.test(query))return null;
  return {query,...!/[\s的]/.test(query)?{title:query}:{}};
}
export function isMusicStatusQuestion(text=''){
  return /(?:音源|渠道|来源|网易|登录)/.test(text)&&/(?:[?？吗]|什么|哪个|是否|有没有|用的是)/.test(text)&&!parseMusicRequest(text)&&!parseCurationRequest(text)&&!/(?:帮我|给我|顺便|播放|点播|点歌|推荐|挑|选|想听|来点)/.test(text);
}
export function musicServiceState(){
  return {provider:'netease',label:'内置网易云音乐',searchSupported:true,hasNeteaseLogin:Boolean(config.ncm.cookie)};
}

// Only explicit listening commands followed by an artist's catalogue are curated.
// Exact song requests must never become broad artist searches.
function artistCatalogueRequest(text) {
  const command = text.match(/^(?:(?:我|你|能不能|能否|可以|能|请你|请|麻烦你|麻烦|帮我|给我|现在|今天|今晚|这次|再)[，,\s]*)*(?:想(?:要)?听|想(?:要)?换|听听|听|播放|放|换(?:成)?|切换(?:成)?|推荐|挑选|挑|选|找|搜索|搜|来)(?:一下|一[些点个张份组]|点|些|几首|[一二两三四五六七八九十\d]+首)?\s*(.+)$/);
  if (!command) return null;
  const tail = command[1];
  const artist = tail.match(/^(.{1,60}?)(?:(?:演唱|唱)?的(?:(?:最新|经典|热门|新))?(?:歌单|歌曲|音乐|作品|曲子|曲目|单曲|歌)(?=$|[吧啊呀呗呢，,。！!?？\s]|听(?:听|一下|会儿|一会儿)?(?:$|[吧啊呀呗呢，,。！!?？\s]))|(?:适合|适用于)(?=.{0,60}(?:歌|音乐|曲子|曲目|单曲)))/)?.[1]?.trim();
  if (!artist || /[，,。！!?？《》]|^(?:你|我|他|她|这|那|一些|几首|什么|安静|好听|轻柔|助眠|催眠|舒缓|温柔|放松|钢琴|爵士|摇滚|纯音乐|轻音乐)/.test(artist)) return null;
  // Listening descriptions are not artist names, even before “的音乐/的歌”.
  // Keep artist catalogue lookup for actual named artists, not generic novelty,
  // mood or scene requests accidentally captured by the catalogue grammar.
  if (/没听过|未听过|没怎么听|不常听|适合|适用于|不同风格|别的风格|其他风格|换口味|新鲜|轻快|舒缓|安静|节奏感|写代码|工作|学习|睡前|深夜|雨夜|清晨|午后/.test(artist)) return null;
  const number = text.match(/([一二两三四五六七八九十]|\d{1,2})首/);
  const values = {一:1,二:2,两:2,三:3,四:4,五:5,六:6,七:7,八:8,九:9,十:10};
  const limit = number ? Math.max(1,Math.min(10,values[number[1]] || Number(number[1]) || 3)) : /几首/.test(text) ? 3 : /歌单/.test(text) ? 5 : 3;
  return {artist,limit};
}

// Conservative scene requests: a listening action plus a style/context, never mood alone.
export function parseCurationRequest(input = '') {
  const text = String(input).trim();
  if (!text || text.length > 1000 || keepCurrentMusic(text) || /《|[“”"]/.test(text)) return null;
  if (/听我说|听起来|听说|听你说/.test(text)) return null;
  // “不应该放点催眠的吗” is an affirmative suggestion; ordinary negations stay negative.
  if (/不(?:是)?应该/.test(text) && !/不(?:是)?应该.{1,60}(?:吗|么|[？?])(?:[？?。！!\s]*)$/.test(text)) return null;
  const affirmative = text.replace(/不(?:是)?应该/g, '应该');
  if (/(?:不要|不想|不用|不需要|别)(?:再|给我|帮我)?(?:放|播|换|听|推荐|搜索|搜|来|挑|选|点播|点歌)|(?:别|不要|不想|不需要|不喜欢).{0,6}(?:助眠|催眠|轻音乐|爵士)/.test(affirmative)) return null;
  const catalogue = artistCatalogueRequest(affirmative);
  const recommendation=/(?:推荐|找|搜|来|放|换|听).{0,12}(?:新歌|没听过|好听的歌|好听的曲子|音乐|曲子|曲目|单曲)|(?:推荐|随机|随便).{0,8}(?:歌|音乐|曲子|曲目|单曲)|推荐(?:几|两|三|一|多)?首|^再?(?:换一首|来首歌|放首歌|放歌|放点音乐)[吧啊！!。]*$/.test(affirmative);
  if (!catalogue && !recommendation && !/(?:想听|放点|放些|放首|放一|放歌|播放|来点|来些|来首|来一|换|切|听点|听些|听一|听首|听(?:安静|助眠|催眠|轻音乐|爵士|钢琴)|适合.+(?:歌|音乐))/.test(affirmative)) return null;
  const styles = [
    {test: /助眠|催眠|睡前|入睡|睡觉|睡眠/, label: '助眠', queries: ['助眠 轻音乐', '睡眠 钢琴']},
    {test: /安静|轻柔|舒缓|温柔|放松/, label: '安静舒缓', queries: ['舒缓 轻音乐', '安静 钢琴']},
    {test: /专注|学习|工作|无歌词|纯音乐/, label: '专注纯音乐', queries: ['专注 纯音乐', '钢琴 纯音乐']},
    {test: /爵士|jazz/i, label: '爵士', queries: ['爵士 轻音乐']},
    {test: /(?:播放|想听|听|放|来|换)(?:点|些|首|一首|成)?钢琴(?:的|音乐|曲)?(?:$|[，,\s])|piano/i, label: '钢琴', queries: ['钢琴 纯音乐']},
    {test: /轻音乐/, label: '轻音乐', queries: ['轻音乐']},
    {test: /摇滚|rock/i, label: '摇滚', queries: ['摇滚']},
    {test: /民谣/, label: '民谣', queries: ['民谣']},
    {test: /电子|electronic/i, label: '电子', queries: ['电子 音乐']},
    {test: /夜晚|深夜|夜里|夜间|今晚|夜色|的夜/, label: '夜晚', queries: ['夜晚 音乐']},
  ];
  const style = styles.find(item => item.test.test(affirmative));
  if (catalogue) return {...catalogue, scene:style?.label || '', label:catalogue.artist+(style ? ' · '+style.label : ''), queries:style ? [catalogue.artist+' '+style.label,catalogue.artist] : [catalogue.artist]};
  return style ? {label: style.label, queries: [...style.queries]} : recommendation ? {label:'新推荐',queries:[]} : null;
}
