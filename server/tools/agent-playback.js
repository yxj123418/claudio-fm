import {playerTool} from './player.js';
import {objectSchema} from './agent-music.js';
import {trackRefs} from './session.js';
import {textSchema} from './registry.js';
const selection={type:'string',enum:['automatic','explicit'],description:'只有用户指定具体歌曲/歌手时用explicit；主题或风格选择用automatic并执行多样性冷却。'};
export const playbackTools=[
 {name:'playback_replace_and_play',effect:'playback',description:'有副作用：替换全部剩余队列，立即播放第一首。仅用于用户明确要求播放或换风格；探索主题请stage_candidates。只能提交已检索验证的曲目。',timeoutMs:2000,parameters:objectSchema({tracks:trackRefs,reason:textSchema,selection},['tracks','reason']),execute:(args,ctx)=>playerTool.execute({action:'replace_queue',...args},ctx)},
 {name:'playback_queue_next',effect:'playback',description:'有副作用：把真实曲目插到当前曲目之后，不打断当前歌曲。',timeoutMs:2000,parameters:objectSchema({tracks:trackRefs,selection},['tracks']),execute:(args,ctx)=>playerTool.execute({action:'queue_next',...args},ctx)},
 {name:'playback_control',effect:'playback',description:'暂停、继续、下一首或调音量；value为0至1。',timeoutMs:2000,parameters:objectSchema({action:{type:'string',enum:['pause','resume','next','volume','volume_up','volume_down']},value:{type:'number',minimum:0,maximum:1}},['action']),execute:(args,ctx)=>playerTool.execute(args,ctx)}
];
