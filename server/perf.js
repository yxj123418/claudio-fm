import {AsyncLocalStorage} from 'node:async_hooks';
import {randomUUID} from 'node:crypto';
const scope=new AsyncLocalStorage();
const traces=new Map();
export const currentTrace=()=>scope.getStore();
export function createTrace(){
  const trace={id:randomUUID(),start:performance.now(),metrics:{},model:'',mark(name,value){if(this.metrics[name]===undefined)this.metrics[name]=Math.round(value)},log(){console.info('[PERF '+this.id+'] '+JSON.stringify({model:this.model,intent:this.intent,mode:this.mode,stopReason:this.stopReason,...this.metrics}))}};
  traces.set(trace.id,trace);while(traces.size>200)traces.delete(traces.keys().next().value);return trace;
}
export function withTrace(trace,fn){return scope.run(trace,fn)}
export function markElapsed(name,start,trace=currentTrace()){trace?.mark(name,performance.now()-start)}
export function audioMilestone(id,stage){const trace=traces.get(id);if(!trace||!['received','playing','error','blocked'].includes(stage))return false;if(trace.metrics['t_frontend_'+stage]!==undefined)return true;trace.mark('t_frontend_'+stage,performance.now()-trace.start);if(stage==='received')trace.mark('t_total_to_audio',performance.now()-trace.start);trace.log();return true}
export const traceSnapshot=id=>{const trace=traces.get(id);return trace?{traceId:id,model:trace.model,intent:trace.intent,mode:trace.mode,stopReason:trace.stopReason,...trace.metrics}:null};
