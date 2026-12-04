import {ProxyAgent,fetch as fetchViaProxy} from 'undici';

// Explicit per-service routing only. Never install a global dispatcher or read a
// disabled OS proxy: choosing a proxy is a user consent boundary for API traffic.
export function normalizeSpeechProxy(value=''){
 const raw=String(value??'');
 if(/[\x00-\x1f\x7f]/.test(raw))throw new Error('语音代理地址不能包含控制字符');
 const text=raw.trim();if(!text)return '';
 let url;try{url=new URL(text);}catch{throw new Error('语音代理地址无效，请填写 http://主机:端口');}
 if(!['http:','https:'].includes(url.protocol)||url.username||url.password||url.search||url.hash||url.pathname!=='/')throw new Error('语音代理只支持不带账号、路径和参数的 HTTP/HTTPS 地址');
 return url.origin;
}
export function createSpeechTransport({getSettings=()=>({}),directFetch=(...args)=>globalThis.fetch(...args),proxyFetch=fetchViaProxy,createAgent=url=>new ProxyAgent(url)}={}){
 let activeUrl='',agent=null;
 const close=()=>{const old=agent;agent=null;activeUrl='';return old?Promise.resolve(old.close()):Promise.resolve();};
 return {
  async fetch(url,options={}){
   const proxyUrl=normalizeSpeechProxy(getSettings().proxyUrl);
   if(proxyUrl!==activeUrl){const old=agent;agent=proxyUrl?createAgent(proxyUrl):null;activeUrl=proxyUrl;if(old)void Promise.resolve(old.close()).catch(()=>{});}
   try{return await (agent?proxyFetch(url,{...options,dispatcher:agent}):directFetch(url,options));}
   catch(error){
    if(options.signal?.aborted)throw options.signal.reason||error;
    const ErrorType=error instanceof TypeError?TypeError:Error;
    const failure=new ErrorType(proxyUrl?'Fish 在线语音连接失败：请检查本应用配置的代理是否正在运行。':'Fish 在线语音直连失败：请检查网络，或在语音设置中配置可用代理。');
    failure.name=error?.name||'NetworkError';failure.code=proxyUrl?'speech_proxy_unavailable':'speech_network_unavailable';failure.cause=error;throw failure;
   }
  },close,
 };
}
