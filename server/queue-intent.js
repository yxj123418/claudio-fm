// Bounded local controls: quoted titles are selectors, never instructions.
const number=value=>{if(/^\d+$/.test(value))return Number(value);const digits={一:1,二:2,两:2,三:3,四:4,五:5,六:6,七:7,八:8,九:9};if(value==='十')return 10;if(value.includes('十')){const [a,b]=value.split('十');return (digits[a]||1)*10+(digits[b]||0);}return digits[value]||0;};
export function queueControl(input=''){
 const text=String(input).trim().replace(/[。！!？?]+$/,'').replace(/^(?:请|麻烦)(?:你)?\s*/,'');
 const stripped=text.replace(/《[^》]*》|“[^”]*”|"[^"]*"/g,'曲名');
 if(!/(?:队列|待播|播放列表)/.test(stripped)||/(?:不要|别|不想|不需要|不用|不能|禁止|怎么|如何|什么意思|是什么意思|只聊|讨论|能否|能不能)/.test(stripped))return null;
 if(/^(?:看看|查看|显示|列出|看一下)(?:当前)?(?:的)?(?:播放队列|队列|待播列表|待播歌曲|播放列表)$/.test(text))return {type:'get_queue',payload:{}};
 const result=payload=>({type:'manage_queue',payload});
 if(/^(?:帮我|给我)?(?:把)?(?:播放队列|队列|待播列表|待播|播放列表)?(?:全部)?(?:清空|清理|清除)(?:(?:播放)?队列|待播列表|待播|播放列表)?(?:一下|掉|了|吧)?$/.test(text))return result({action:'clear'});
 if(/(?:倒序|反转)/.test(stripped)&&!/排序规则/.test(stripped))return result({action:'reverse'});
 const ordered=text.match(/按\s*([\d一二两三四五六七八九十、,，\s]+)\s*(?:的)?顺序(?:排列|排序)(?:播放队列|队列|待播列表|待播|播放列表)/);
 if(ordered)return result({action:'reorder',order:ordered[1].split(/[、,，\s]+/).filter(Boolean).map(number)});
 if(/(?:按|按照).*(?:排序|排列)/.test(stripped)||/(?:排序|排列).*(?:按|按照)/.test(stripped)){
  const by=/歌手|艺人/.test(stripped)?'artist':/歌名|标题|名称/.test(stripped)?'title':/时长|长度/.test(stripped)?'duration':null;
  if(by)return result({action:'sort',by,direction:/降序|从长到短|从大到小|Z.*A/i.test(stripped)?'desc':'asc'});
 }
 const positions=[...text.matchAll(/第\s*([\d一二两三四五六七八九十]+)\s*(?:首|个|位)/g)].map(m=>number(m[1]));
 const title=text.match(/《([^》]+)》|“([^”]+)”|"([^"]+)"/),selector=title?{title:title[1]||title[2]||title[3]}:positions.length?{position:positions[0]}:null;
 if(selector&&/(?:删除|移除|删掉|移出|去掉)/.test(stripped))return result({action:'remove',...selector});
 if(selector&&/(?:移到|挪到|放到|调到|排到|置顶|上移|下移)/.test(stripped)){
  let to=title?positions[0]:positions[1];
  if(/置顶/.test(stripped))to=1;
  if(!title&&/上移/.test(stripped))to=positions[0]-1;
  if(!title&&/下移/.test(stripped))to=positions[0]+1;
  if(Number.isInteger(to))return result({action:'move',...selector,to});
 }
 return null;
}

// Only an explicit queue editing request may grant the native agent mutation tools.
export function isQueueEditRequest(input=''){
 const text=String(input).replace(/《[^》]*》|“[^”]*”|"[^"]*"/g,'曲名');
 return /队列|待播|播放列表/.test(text)&&/清空|清理|删除|移除|删掉|移出|去掉|排序|排列|移到|挪到|放到|调到|排到|排.{0,4}前|置顶|上移|下移/.test(text)&&!/(?:不要|别|不想|不需要|不用|不能|禁止|怎么|如何|什么意思|是什么意思|只聊|讨论|能否|能不能|有没有)/.test(text);
}
