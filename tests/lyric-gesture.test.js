import test from 'node:test';
import assert from 'node:assert/strict';
import {bindLyricGestures} from '../pwa/lyric-gesture.js';
class Surface extends EventTarget {
 constructor(){super();this.capture=new Set();this.classes=new Set();this.classList={add:name=>this.classes.add(name),remove:(...names)=>names.forEach(n=>this.classes.delete(n))}}
 setPointerCapture(id){this.capture.add(id)}hasPointerCapture(id){return this.capture.has(id)}releasePointerCapture(id){this.capture.delete(id)}
}
function fixture(){
 const root=new Surface(),win=new Surface(),doc=new Surface(),calls=[],busy=[];
 const resize={resize:true,closest:()=>null},blank={closest:()=>null},button={closest:()=>true};
 const dispose=bindLyricGestures({root,resizeHandle:{contains:t=>t===resize},api:{gesture:data=>calls.push(data)},onBusy:v=>busy.push(v),windowTarget:win,documentTarget:doc});
 const send=(type,target=blank,more={})=>{const e=new Event(type,{cancelable:true});Object.defineProperty(e,'target',{value:target});Object.assign(e,{pointerId:1,button:0,isPrimary:true,...more});root.dispatchEvent(e);return e};
 return {root,win,doc,resize,blank,button,calls,busy,dispose,send};
}
test('歌词空白与文字同样可拖动，捕获后放开不会粘住',()=>{
 const f=fixture();assert.equal(f.send('pointerdown').defaultPrevented,true);assert.ok(f.root.hasPointerCapture(1));f.send('pointermove');f.send('pointerup');f.send('pointermove');
 assert.deepEqual(f.calls.map(c=>c.phase),['start','move','end']);assert.equal(f.calls[0].kind,'move');assert.deepEqual(f.busy,[true,false]);assert.equal(f.root.capture.size,0);assert.equal(f.root.classes.size,0);f.dispose();
});
test('工具按钮和右键不启动拖动，缩放只走缩放路径',()=>{
 const f=fixture();f.send('pointerdown',f.button);f.send('pointerdown',f.blank,{button:2});assert.equal(f.calls.length,0);f.send('pointerdown',f.resize);f.send('pointerdown');assert.equal(f.calls.length,1);assert.equal(f.calls[0].kind,'resize');f.send('pointerup');f.dispose();
});
test('失去捕获、隐藏或失焦后终止手势，第二根指针不能抢占',()=>{
 const f=fixture();f.send('pointerdown');f.send('pointermove',f.blank,{pointerId:2});assert.equal(f.calls.length,1);f.send('lostpointercapture');assert.equal(f.calls.at(-1).cancel,true);f.send('pointerdown');f.win.dispatchEvent(new Event('blur'));assert.equal(f.calls.at(-1).cancel,true);f.send('pointerdown');f.doc.hidden=true;f.doc.dispatchEvent(new Event('visibilitychange'));assert.equal(f.calls.at(-1).cancel,true);f.dispose();assert.equal(f.root.capture.size,0);
});
