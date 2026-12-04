import {recordMusicTool} from '../music-flow.js';
import {withMusicBudget} from '../music-budget.js';
import {markElapsed} from '../perf.js';

const failure=(code,message)=>({ok:false,error:{code,message}});
/** Deliberately bounded JSON-schema subset used by the registered tools. No coercion. */
export function validateArgs(value,schema,at='args') {
  if(schema.anyOf&&!schema.anyOf.some(s=>!validateArgs(value,s,at)))return at+' 不符合允许的参数结构';
  if(schema.enum&&!schema.enum.some(v=>v===value))return at+' 不是允许的取值';
  if(schema.type==='object'){
    if(!value||typeof value!=='object'||Array.isArray(value))return at+' 必须是对象';
    if(Object.keys(value).length>40)return at+' 参数过多';
    for(const key of schema.required||[])if(!Object.hasOwn(value,key))return at+'.'+key+' 为必填项';
    for(const [key,item] of Object.entries(value)){
      const property=schema.properties&&Object.hasOwn(schema.properties,key)?schema.properties[key]:null;
      if(!property){if(schema.additionalProperties===false)return at+'.'+key+' 是未知参数';continue;}
      const error=validateArgs(item,property,at+'.'+key);if(error)return error;
    }
  }else if(schema.type==='array'){
    if(!Array.isArray(value))return at+' 必须是数组';
    if(value.length>(schema.maxItems??100)||value.length<(schema.minItems??0))return at+' 数量超出范围';
    for(const item of value){const error=validateArgs(item,schema.items||{},at+'[]');if(error)return error;}
  }else if(schema.type==='string'){
    if(typeof value!=='string'||value.length>(schema.maxLength??2000)||value.trim().length<(schema.minLength??0))return at+' 文本长度或类型不正确';
    if(schema.pattern&&!new RegExp(schema.pattern).test(value))return at+' 格式不正确';
  }else if(['number','integer'].includes(schema.type)){
    if(typeof value!=='number'||!Number.isFinite(value)||(schema.type==='integer'&&!Number.isInteger(value))||value<(schema.minimum??-Infinity)||value>(schema.maximum??Infinity))return at+' 数值超出范围';
  }else if(schema.type==='boolean'&&typeof value!=='boolean')return at+' 必须是布尔值';
  return null;
}
export class ToolRegistry {
  constructor({logger=console.info}={}){this.entries=new Map();this.logger=logger;}
  register(tool){
    if(!tool||!/^[_a-z][_a-z0-9]{0,63}$/.test(tool.name)||!tool.description||tool.parameters?.type!=='object'||typeof tool.execute!=='function'||!(tool.timeoutMs>0))throw new Error('无效工具定义');
    if(this.entries.has(tool.name))throw new Error('工具已注册：'+tool.name);
    this.entries.set(tool.name,Object.freeze({...tool,parameters:structuredClone(tool.parameters)}));return this;
  }
  get(name){return this.entries.get(name);}
  toOpenAITools(filterNames){return [...this.entries.values()].filter(t=>!filterNames||filterNames.includes(t.name)).map(t=>({type:'function',function:{name:t.name,description:t.description,parameters:structuredClone(t.parameters)}}));}
  async run(name,args={},ctx={}){
    const started=performance.now(),tool=this.get(name);let timer,result,signal,onAbort;
    const controller=new AbortController();
    try{
      if(!tool)return result=failure('unknown_tool','不支持的工具');
      const error=validateArgs(args,tool.parameters);if(error)return result=failure('invalid_arguments',error);
      signal=ctx.signal?AbortSignal.any([ctx.signal,controller.signal]):controller.signal;
      if(signal.aborted||ctx.valid?.()===false)return result=failure('cancelled','操作已取消');
      const deadline=Math.min(tool.timeoutMs,Math.max(1,Number(ctx.timeoutMs)||tool.timeoutMs));
      const timeout=new Promise(resolve=>{timer=setTimeout(()=>{controller.abort();resolve(failure('search_timeout','操作超时，当前播放保持不变'));},deadline);});
      const cancelled=new Promise(resolve=>{onAbort=()=>resolve(failure(controller.signal.aborted?'search_timeout':'cancelled','操作已取消或超时'));signal.addEventListener('abort',onAbort,{once:true});});
      result=await Promise.race([withMusicBudget(deadline,()=>Promise.resolve().then(()=>tool.execute(structuredClone(args),{...ctx,signal}))),timeout,cancelled]);
      if(!result||typeof result.ok!=='boolean')result=failure('invalid_result','工具返回格式异常');
      return result;
    }catch(error){return result=failure(['permission_denied','unavailable','rate_limited','login_expired','search_timeout','not_found','invalid_arguments'].includes(error?.code)?error.code:'tool_error',({permission_denied:'当前账号没有这些歌曲的完整播放权限，未使用试听替代。',unavailable:'网易云连接失败，当前播放保持不变。',search_timeout:'检索超时，当前播放保持不变。',not_found:'未取得符合要求的完整可播曲目。'})[error?.code]||'工具暂不可用，当前播放保持不变');}
    finally{recordMusicTool(name,args,result);clearTimeout(timer);if(onAbort)signal?.removeEventListener('abort',onAbort);if(tool?.catalogue){markElapsed('t_music',started);markElapsed('t_music_resolve',started);}try{this.logger('[TOOL '+String(name).replace(/[^a-z0-9_]/gi,'').slice(0,64)+'] ok='+Boolean(result?.ok)+' '+Math.round(performance.now()-started)+'ms'+(result?.error?' code='+result.error.code:''));}catch{}}
  }
}
export const textSchema={type:'string',minLength:1,maxLength:200};
export const limitSchema={type:'integer',minimum:1,maximum:10};
