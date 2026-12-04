import test from 'node:test';import assert from 'node:assert/strict';
import {PanelHoverController,inPanelBridge} from '../pwa/panel-hover.js';
function setup(){
 let now=0,id=0,active=null,enabled=true;const timers=new Map(),calls=[];
 const c=new PanelHoverController({getActive:()=>active,enabled:()=>enabled,open:(name,options)=>{active=name;calls.push(['open',name,options]);c.opened()},close:()=>{active=null;calls.push(['close']);c.closed()},setTimer:(fn,ms)=>{timers.set(++id,{fn,at:now+ms});return id},clearTimer:id=>timers.delete(id)});
 return {c,calls,active:()=>active,setActive:value=>active=value,setEnabled:value=>enabled=value,tick(ms){const end=now+ms;while(true){const next=[...timers].sort((a,b)=>a[1].at-b[1].at).find(([,v])=>v.at<=end);if(!next)break;now=next[1].at;timers.delete(next[0]);next[1].fn()}now=end}};
}
test('六个入口分别悬停打开对应面板，不要求点击且不请求抢焦点',()=>{
 const s=setup();for(const name of ['player','volume','chat','visual','queue','settings']){s.c.enter(name);s.tick(80);assert.equal(s.active(),name);assert.deepEqual(s.calls.at(-1),['open',name,{focus:false}])}
});
test('快速经过入口只打开最后悬停项，没有旧定时器串台',()=>{
 const s=setup();s.c.enter('player');s.tick(40);s.c.enter('volume');s.tick(40);assert.equal(s.active(),null);s.tick(40);assert.equal(s.active(),'volume');assert.equal(s.calls.length,1);
});
test('移出入口与面板区域自动收起，连续外部移动不推迟关闭',()=>{
 const s=setup();s.c.enter('chat');s.tick(80);s.c.leave();s.tick(100);s.c.leave();s.tick(80);assert.equal(s.active(),null);assert.deepEqual(s.calls.at(-1),['close']);
});
test('进入面板或跨越安全间隙取消收起，面板内移动不重载',()=>{
 const s=setup();s.c.enter('settings');s.tick(80);s.c.leave();s.tick(100);s.c.keep();s.tick(500);assert.equal(s.active(),'settings');s.c.keep();s.tick(500);assert.equal(s.calls.length,1);
});
test('拖动滑块到区域外时保留面板，松手后才收起',()=>{
 const s=setup();s.c.enter('volume');s.tick(80);s.c.hold(true);s.c.leave();s.tick(500);assert.equal(s.active(),'volume');s.c.hold(false);s.tick(180);assert.equal(s.active(),null);
});
test('关闭键或Esc不会因鼠标还停在同一入口立刻重开，重新进入可打开',()=>{
 const s=setup();s.c.enter('player');s.tick(80);s.c.closed(true);s.setActive(null);s.c.enter('player');s.tick(300);assert.equal(s.active(),null);assert.equal(s.calls.length,1);s.c.leave();s.c.enter('player');s.tick(80);assert.equal(s.active(),'player');assert.equal(s.calls.length,2);
 s.c.enter('volume');s.tick(80);assert.equal(s.active(),'volume');
});
test('进入另一个入口取消旧关闭倒计时',()=>{
 const s=setup();s.c.enter('chat');s.tick(80);s.c.leave();s.tick(100);s.c.enter('visual');s.tick(80);s.tick(200);assert.equal(s.active(),'visual');assert.equal(s.calls.some(call=>call[0]==='close'),false);
});
test('沉浸/隐藏/卸载期间不展开或误关闭，非法入口不被接受',()=>{
 const s=setup();s.c.enter('player');s.setEnabled(false);s.tick(80);assert.equal(s.active(),null);s.setEnabled(true);s.c.enter('bad');s.tick(100);assert.equal(s.active(),null);s.c.enter('settings');s.c.destroy();s.tick(1000);assert.equal(s.active(),null);
});
test('四边入口与面板之间仅狭窄过渡通道安全，整个透明窗口不是热区',()=>{
 const rail={left:10,right:60,top:50,bottom:350};
 assert.equal(inPanelBridge(70,100,rail,{left:80,right:450,top:20,bottom:600}),true);
 assert.equal(inPanelBridge(70,400,rail,{left:80,right:450,top:20,bottom:600}),false);
 assert.equal(inPanelBridge(0,100,rail,{left:-420,right:-10,top:20,bottom:600}),true);
 const horizontal={left:50,right:350,top:10,bottom:60};
 assert.equal(inPanelBridge(100,70,horizontal,{left:20,right:450,top:80,bottom:600}),true);
 assert.equal(inPanelBridge(100,0,horizontal,{left:20,right:450,top:-600,bottom:-10}),true);
 assert.equal(inPanelBridge(NaN,0,rail,horizontal),false);
});

test('按住滑块、文字或拖动区时经过其他入口不切换面板',()=>{const s=setup();s.c.enter('volume');s.tick(80);s.c.hold(true);s.c.enter('chat');s.tick(300);assert.equal(s.active(),'volume');s.c.hold(false);s.c.enter('chat');s.tick(80);assert.equal(s.active(),'chat')});


test('编辑聊天后锁定面板，鼠标移出及松手都不自动收起',()=>{
 const s=setup();s.c.enter('chat');s.tick(80);s.c.pin('chat');s.c.hold(true);s.c.leave();s.c.hold(false);s.tick(1000);assert.equal(s.active(),'chat');assert.equal(s.calls.some(call=>call[0]==='close'),false);
});
test('聊天锁定取消待执行的收起和切换，其他入口悬停不抢走聊天',()=>{
 const s=setup();s.c.enter('chat');s.tick(80);s.c.leave();s.tick(100);s.c.pin('chat');s.tick(500);assert.equal(s.active(),'chat');
 s.c.enter('settings');s.tick(500);assert.equal(s.active(),'chat');s.c.opened('chat');s.c.leave();s.tick(500);assert.equal(s.active(),'chat');
});
test('主动关闭或切换页面会解除聊天锁定，之后普通悬停收起仍有效',()=>{
 const s=setup();s.c.enter('chat');s.tick(80);s.c.pin('chat');s.c.closed(true);s.setActive(null);s.c.leave();s.c.enter('player');s.tick(80);assert.equal(s.active(),'player');s.c.leave();s.tick(180);assert.equal(s.active(),null);
 s.c.enter('chat');s.tick(80);s.c.pin('chat');s.c.opened('settings');s.setActive('settings');s.c.leave();s.tick(180);assert.equal(s.active(),null);
});
test('无法锁定未打开的面板，已排队的悬停切换也会被聊天编辑取消',()=>{
 const s=setup();s.c.pin('chat');s.c.enter('volume');s.tick(80);s.c.leave();s.tick(180);assert.equal(s.active(),null);
 s.c.enter('chat');s.tick(80);s.c.enter('settings');s.tick(40);s.c.pin('chat');s.tick(500);assert.equal(s.active(),'chat');
});
