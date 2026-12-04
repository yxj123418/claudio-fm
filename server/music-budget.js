import {AsyncLocalStorage} from 'node:async_hooks';
const budgets=new AsyncLocalStorage();
export function musicTimeout(defaultMs){const deadline=budgets.getStore();if(!deadline)return defaultMs;const left=deadline-Date.now();if(left<=0)throw Object.assign(new Error('歌曲检索超时，当前播放保持不变'),{code:'search_timeout'});return Math.max(1,Math.min(defaultMs,left,3500))}
export function withMusicBudget(ms,task){return budgets.run(Math.min(budgets.getStore()||Infinity,Date.now()+ms),task)}
