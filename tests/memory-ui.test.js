import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const {LibrarySettings}=await import('../pwa/library-controller.js');
class Element extends EventTarget {
 constructor(tag='div',id=''){super();Object.assign(this,{tagName:tag.toUpperCase(),id,children:[],dataset:{},attributes:{},value:'',disabled:false,open:false,textContent:''})}
 append(...nodes){this.children.push(...nodes)}
 replaceChildren(...nodes){this.children=nodes}
 setAttribute(key,value){this.attributes[key]=value}
 removeAttribute(key){delete this.attributes[key]}
 click(){if(!this.disabled)this.dispatchEvent(new Event('click'))}
}
const flush=async()=>{for(let n=0;n<8;n++)await new Promise(r=>setImmediate(r))};
function setup(t){
 const elements=new Map(),get=id=>{if(!elements.has(id))elements.set(id,new Element('div',id));return elements.get(id)};
 const document={getElementById:get,querySelectorAll:()=>[],createElement:tag=>new Element(tag)};
 const window=new EventTarget();window.confirm=()=>true;const previous={document:globalThis.document,window:globalThis.window};globalThis.document=document;globalThis.window=window;t.after(()=>{for(const key of ['document','window']){if(previous[key]===undefined)delete globalThis[key];else globalThis[key]=previous[key]}});
 let data={items:[{id:'one',category:'hobby',value:'摄影',updatedAt:new Date().toISOString()}],total:1,revision:4,summary:{facts:1,tasteNotes:0,likedTracks:0,memoryCount:1},learning:{configured:true}},calls=[];
 t.mock.method(globalThis,'fetch',async(url,init)=>{calls.push({url,init});if(init?.method==='DELETE'){data={...data,items:[],total:0,revision:5,summary:{...data.summary,facts:0,memoryCount:0}};return Response.json({ok:true})}return Response.json(data)});
 return {get,window,view:new LibrarySettings(),calls};
}
test('记忆页单选后才能删；点击永久删除发送正确ID/修订，成功后不会误启用按钮',async t=>{
 const {get,view,calls}=setup(t);await view.loadMemory();assert.equal(get('memory-delete').disabled,true);
 const row=get('memory-list').children[0],radio=row.children[0];assert.equal(radio.type,'radio');assert.equal(radio.name,'personal-memory');radio.dispatchEvent(new Event('change'));
 assert.equal(get('memory-delete').disabled,false);get('memory-delete').click();await flush();
 const deleted=calls.find(call=>call.init?.method==='DELETE');assert.deepEqual(JSON.parse(deleted.init.body),{all:false,id:'one',revision:4,confirmed:true});
 assert.equal(get('memory-delete').disabled,true);assert.equal(get('memory-clear').disabled,true);assert.match(get('memory-summary').textContent,/永久删除/);
});
test('取消确认不删除；清空明确告知无法撤销/历史保留',async t=>{
 const {get,view,window,calls}=setup(t);await view.loadMemory();let confirmation;
 window.confirm=text=>{confirmation=text;return false};get('memory-clear').click();await flush();
 assert.equal(calls.some(call=>call.init?.method==='DELETE'),false);assert.match(confirmation,/无法撤销/);assert.match(confirmation,/回收站/);assert.match(confirmation,/历史对话/);
 window.confirm=()=>true;get('memory-clear').click();await flush();assert.equal(JSON.parse(calls.find(call=>call.init?.method==='DELETE').init.body).all,true);
});
test('记忆筛选不再把聊天和播放日志混成长期事实',()=>{
 const html=fs.readFileSync(new URL('../pwa/index.html',import.meta.url),'utf8'),section=html.slice(html.indexOf('id="settings-memory"'),html.indexOf('id="settings-storage"'));
 assert.doesNotMatch(section,/<option value="(?:message|play|event)">/);assert.match(section,/value="routine"/);assert.match(section,/value="emotion"/);assert.match(section,/memory-delete/);
});
