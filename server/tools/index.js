import {createExplorationTools} from './agent-music.js';
import {sessionTools} from './session.js';
import {playbackTools} from './agent-playback.js';
import {ToolRegistry} from './registry.js';
import {createMusicTools} from './music.js';
import {playerTool} from './player.js';
import {getQueueTool,manageQueueTool} from './queue.js';
import {profileTools} from './profile.js';
import {envTool} from './env.js';
import {state} from '../state.js';
import {streamHub} from '../ws.js';
import {getEnvironmentSnapshot,getUserCorpusSnapshot} from '../context.js';
export function createTools(defaults={},music={}){
  const registry=new ToolRegistry();for(const tool of [...createMusicTools(music),...createExplorationTools(music),...sessionTools,...playbackTools,playerTool,getQueueTool,manageQueueTool,...profileTools,envTool])registry.register(tool);
  const execute=registry.run.bind(registry);
  registry.run=(name,args,ctx={})=>{const corpus=getUserCorpusSnapshot();return execute(name,args,{store:state,broadcast:(...data)=>streamHub.broadcast(...data),environment:getEnvironmentSnapshot,corpus,playlists:corpus.playlists,...defaults,...ctx});};
  return registry;
}
export const tools=createTools();
export function unwrapTool(result){if(result.ok)return result.data;throw Object.assign(new Error(result.error.message),{code:result.error.code});}
