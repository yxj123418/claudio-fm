// Shared deterministic vocabulary: routing and catalogue fallback use the same meaning.
export const STYLE_LABELS=['爵士','电子','民谣','摇滚','古典','轻音乐','嘻哈','流行','氛围','布鲁斯','放克','灵魂','雷鬼','拉丁'];
const moods=[
 {test:/激情|带劲|热血|燃|炸裂|动感|高能|振奋|激昂/,style:'摇滚',mood:'激情',queries:['摇滚 燃','节奏 电子','运动 燃曲']},
 {test:/轻快|欢快|开心|快乐|活泼/,style:'流行',mood:'轻快',queries:['轻快 流行','欢快 民谣','快乐 节奏']},
 {test:/舒缓|安静|柔和|轻柔|温柔|平静|放松/,style:'轻音乐',mood:'舒缓',queries:['舒缓 轻音乐','安静 钢琴','放松 纯音乐']},
 {test:/节奏感强|律动|强节奏/,style:'电子',mood:'节奏感强',queries:['节奏 电子','律动 放克','运动 电子']}
];
export function musicStyleRequest(input=''){
 const text=String(input).replace(/《[^》]*》|[“"][^”"]*[”"]/g,'曲目');
 let result=null;
 for(const clause of text.split(/[，,。；;！？!?\n]+|但是|不过|而是/)){
  if(/什么意思|这个词|这句话|怎么翻译|只聊|别换|不要换|不换/.test(clause))continue;
  const verbs=clause.matchAll(/(?:想(?:要)?听|来(?:点|些|一些)|放(?:点|些|一些)|播(?:点|些|一些)|听(?:点|些|一些)|换(?:成|点|个|一些)|播放)/g);
  for(const match of verbs){
   const before=clause.slice(0,match.index),tail=clause.slice(match.index+match[0].length).trim();
   if(/(?:不|不要|别|不用|不需要|不想)(?:再|给我|帮我)?$/.test(before)||/^(?:你说|你讲|你聊|你的|我说|说|故事|解释)/.test(tail))continue;
   const style=STYLE_LABELS.find(s=>tail.includes(s)),mood=moods.find(m=>m.test.test(tail));
   const descriptor=tail.match(/^(.{1,12}?)(?:一点|一些|点)(?:的|儿)(?:歌|音乐)?[吧啊呀]?$/)?.[1];
   if(!style&&!mood&&!descriptor)continue;
   result={style:style||mood?.style||'',mood:mood?.mood||descriptor||'',queries:style?[style,style+' 精选']:mood?.queries||[descriptor+' 音乐',descriptor+' 歌单'],scene:/深夜|雨夜|睡前|清晨|午后|工作|写代码/.exec(tail)?.[0]||''};
  }
 }
 return result;
}
