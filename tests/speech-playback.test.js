import test from 'node:test';
import assert from 'node:assert/strict';
import {SpeechPlayback} from '../pwa/speech-playback.js';
import {SpeechQueue} from '../pwa/speech-queue.js';

const tick=()=>new Promise(resolve=>setImmediate(resolve));
function fixture({open=async()=>{},play=async()=>{}}={}) {
 const audio=new EventTarget();Object.assign(audio,{currentTime:0,error:null,paused:true,plays:0,pause(){this.paused=true},async play(){this.plays++;await play(this);this.paused=false;this.dispatchEvent(new Event('playing'))}});
 const opens=[];const source={stop(){},async open(url,options){opens.push({url,...options});audio.error=null;await open(url,options)}};
 let ended=0,failed=0,blocked=0;
 const player=new SpeechPlayback(audio,{source,onBlocked:()=>blocked++});
 const start=url=>player.play(url,{onEnded:()=>ended++,onError:()=>failed++});
 return {audio,source,opens,player,start,get ended(){return ended},get failed(){return failed},get blocked(){return blocked}};
}

test('解码失败只用同一语音地址降级一次，成功后继续等真正结束，不丢当前句',async()=>{
 const f=fixture({open:async(url,{native})=>{if(!native)throw Error('MSE failure')}});
 await f.start('/api/tts/stream?id=test');
 assert.deepEqual(f.opens,[{url:'/api/tts/stream?id=test',native:false},{url:'/api/tts/stream?id=test',native:true}]);
 assert.equal(f.ended,0);assert.equal(f.failed,0);assert.equal(f.audio.plays,1);
 f.audio.dispatchEvent(new Event('ended'));assert.equal(f.ended,1);assert.equal(f.player.current,null);
});

test('播放器error事件和play拒绝同时发生，也只降级一次，不误跳过队列下一句',async()=>{
 let calls=0;const f=fixture({play:async audio=>{if(++calls===1){audio.error={code:3};audio.dispatchEvent(new Event('error'));throw Error('same failure')}}});
 const played=[];const queue=new SpeechQueue(item=>{played.push(item.id);f.player.play(item.audioUrl,{onEnded:()=>queue.finish(item.id),onError:()=>queue.finish(item.id)})});
 queue.push({id:'a',audioUrl:'a'});queue.push({id:'b',audioUrl:'b'});await tick();await tick();
 assert.deepEqual(played,['a']);assert.equal(f.opens.length,2);
 f.audio.dispatchEvent(new Event('ended'));await tick();assert.deepEqual(played,['a','b']);assert.equal(queue.active.id,'b');
 f.player.stop();
});

test('自动播放权限阻止时保留当前播报，用户交互恢复，不静默丢弃',async()=>{
 let first=true;const f=fixture({play:async()=>{if(first){first=false;throw new DOMException('blocked','NotAllowedError')}}});
 await f.start('a');assert.equal(f.blocked,1);assert.equal(f.failed,0);assert.ok(f.player.current);
 await f.player.resume();assert.equal(f.audio.plays,2);assert.equal(f.opens.length,2);assert.equal(f.opens[1].native,false);
 f.audio.dispatchEvent(new Event('ended'));assert.equal(f.ended,1);
});

test('用户取消后旧的open完成不得再播放，也不得清空新播报',async()=>{
 let release;const pending=new Promise(resolve=>release=resolve);
 const f=fixture({open:async url=>{if(url==='old')await pending}});
 const old=f.start('old');await f.start('new');release();await old;
 assert.equal(f.audio.plays,1);assert.equal(f.player.current.url,'new');assert.equal(f.failed,0);
 f.audio.dispatchEvent(new Event('ended'));assert.equal(f.ended,1);
});

test('原生降级也失败时只报告一次终态错误，取消后不再触发回调',async()=>{
 const f=fixture({open:async()=>{throw Error('offline')}});await f.start('a');
 assert.equal(f.opens.length,2);assert.equal(f.failed,1);assert.equal(f.ended,0);
 f.audio.error={code:4};f.audio.dispatchEvent(new Event('error'));assert.equal(f.failed,1);
});

test('异步分块错误触发同源降级；后半句恢复保留已有播放进度',async()=>{
 const f=fixture();await f.start('a');f.audio.currentTime=1.25;f.source.onError(Error('decode'));
 await tick();f.audio.dispatchEvent(new Event('loadedmetadata'));
 assert.equal(f.opens.length,2);assert.equal(f.opens[1].native,true);assert.equal(f.audio.currentTime,1.25);
 f.audio.dispatchEvent(new Event('ended'));assert.equal(f.ended,1);
});
