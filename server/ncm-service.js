import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {createRequire} from 'node:module';
import {createPlaybackBootstrap} from './ncm-bootstrap.js';
const require=createRequire(import.meta.url);
const endpoints={cloudsearch:'cloudsearch',search:'search',song_url_v1:'song_url_v1',song_detail:'song_detail',lyric:'lyric',lyric_new:'lyric_new',login_qr_key:'login_qr_key',login_qr_create:'login_qr_create',login_qr_check:'login_qr_check',login_status:'login_status',recommend_songs:'recommend_songs',artist_top_song:'artist_top_song',playlist_detail:'playlist_detail',toplist:'toplist',top_list:'top_list',top_song:'top_song'};

export function createNcmClient({load=require,bootstrap=createPlaybackBootstrap(),runtimeDir=os.tmpdir()}={}) {
  let request;
  async function invoke(name,params,options) {
    if(!endpoints[name])throw new Error('不支持的内置音乐接口');
    if(name==='song_url_v1')await bootstrap();
    // 只加载允许的上游模块，不启动公开 HTTP 服务、匿名账号或解锁插件。
    if(!request) {
      process.env.DOTENV_CONFIG_QUIET='true';
      const token=path.join(runtimeDir,'anonymous_token');
      if(!fs.existsSync(token))fs.closeSync(fs.openSync(token,'ax'));
      request=load('@neteasecloudmusicapienhanced/api/util/request.js');
    }
    const fn=load('@neteasecloudmusicapienhanced/api/module/'+endpoints[name]+'.js');
    return fn({...params,unblock:'false',randomCNIP:false,timeout:Math.max(1,Math.min(8500,options.timeoutMs || 8500))},request);
  }
  return {
    async request(name,params={},options={}) {
      if(!endpoints[name])throw new Error('不支持的内置音乐接口');
      let result;
      try { result=await invoke(name,params,options); }
      catch(error) {
        if(error instanceof NcmError || /初始化失败/.test(error?.message||''))throw error;
        throw ncmFailure(error?.body?.code || error?.status || 0);
      }
      const code=result.body?.code;
      if(result.status>=400 || (code!==undefined && Number(code)!==200 && !(name==='login_qr_check' && [800,801,802,803].includes(Number(code)))))throw ncmFailure(code||result.status);
      return result.body;
    },
  };
}
export const ncmClient=createNcmClient();
export function bundledMusicStatus() {
  try{return {bundled:true,version:require('@neteasecloudmusicapienhanced/api/package.json').version}}
  catch{return {bundled:false,version:null}}
}

// Only stable, localized error categories cross the adapter boundary. Upstream
// payloads can contain request credentials and are never copied into chat/logs.
export class NcmError extends Error {
  constructor(message,code='unavailable'){super(message);this.name='NcmError';this.code=code;}
}
function ncmFailure(code){
  if([301,302,401].includes(Number(code)))return new NcmError('网易云登录已失效，请重新扫码登录；当前歌曲保持不变','login_expired');
  if([405,429,460].includes(Number(code)))return new NcmError('网易云请求过于频繁或触发风控，请稍后重试','rate_limited');
  return new NcmError('网易云服务连接失败，请检查网络后重试（不是未找到歌曲）','unavailable');
}
