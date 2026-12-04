import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
const root=fs.mkdtempSync(path.join(os.tmpdir(),'claudio-intent-races-'));process.env.CLAUDIO_DATA_DIR=root;process.env.CLAUDIO_ENV_PATH=path.join(root,'.env');process.env.STATE_DB_PATH=path.join(root,'state.json');
const {StateStore}=await import('../server/state.js');const {config}=await import('../server/config.js');const {createIntentRouter}=await import('../server/intent-router.js');const {classifyIntent}=await import('../server/intent.js');
config.deepseek.channel='custom';config.deepseek.apiKey='fixture';
const classification=(name='Band',sentiment='positive',intent='MUSIC_CHAT')=>({intent,confidence:.95,entities:{artists:[name],tracks:[],playlist_keywords:[],mood:'',scene:'',sentiment},explicit_play:false});
const track={id:'local:track',title:'song',artist:'Band',url:'/music/song.wav',source:'local'};
function rig({discover=async()=>[track],classify=async()=>classification()}={}){
 const store=new StateStore(path.join(root,Math.random()+'.json')),events=[];let calls=0;
 const hub=createIntentRouter({store,broadcast:(type,payload)=>events.push({type,payload}),reply:()=>{let result={};return {update(){},finish(text){result={message:{text}}},get result(){return result}}},context:async()=>({systemPrompt:'',userPrompt:'',fragments:{corpus:{playlists:{collections:[]}},environment:{},availableTracks:[]}}),llm:async()=>{calls++;return {say:'一起慢慢听。',play:[],actions:[]}},resolve:async items=>items.map(i=>({...track,...i})),discover,activate:async t=>store.setNowPlaying(t),control:async()=>({}),classify});
 return {store,hub,events,get calls(){return calls},send:async text=>hub.handle(text,{message:store.addMessage({role:'user',text})})};
}
test('空闲时确认预热曲目直接播放，不额外调用分类或聊天模型',async()=>{
 const r=rig();await r.send('喜欢Band');await r.hub.drain();assert.equal(r.store.getNowPlaying(),null);const before=r.calls;const result=await r.send('来一首');assert.equal(result.intent,'ACCEPT_SUGGESTION');assert.equal(r.calls,before);assert.equal(r.store.getNowPlaying().id,track.id);
});
test('预热未完成的确认不会丢失；准备好后自动插到下一首而不打断',async()=>{
 let release;const gate=new Promise(r=>release=r),r=rig({discover:async()=>{await gate;return [track]}});r.store.setNowPlaying({...track,id:'local:playing'});await r.send('喜欢Band');await r.send('好啊');assert.equal(r.store.getQueue().length,0);release();await r.hub.drain();assert.equal(r.store.getQueue()[0].id,track.id);assert.equal(r.store.getNowPlaying().id,'local:playing');assert.equal(r.store.getPendingSuggestion(),null);
});
test('新话题和主动换曲使旧预热失效，不回填过期候选',async()=>{
 for(const change of ['topic','track']){let release;const gate=new Promise(r=>release=r);let topic=false;const r=rig({discover:async()=>{await gate;return [track]},classify:async()=>topic?classification('','neutral','CHAT'):classification()});await r.send('喜欢Band');if(change==='topic'){topic=true;await r.send('聊聊今天的工作')}else r.store.setNowPlaying({...track,id:'local:new'});release();await r.hub.drain();assert.equal(r.store.getPendingSuggestion(),null);assert.equal(r.store.getQueue().length,0)}
});
test('负面音乐聊天从不预热；已经接受但预热失败时清理并解释',async()=>{
 let searched=0;const negative=rig({classify:async()=>classification('Band','negative'),discover:async()=>{searched++;return [track]}});await negative.send('我不喜欢Band');await negative.hub.drain();assert.equal(searched,0);assert.equal(negative.store.getMusicAvoidance().exclude_artists[0],'Band');
 let fail;const gate=new Promise((_,reject)=>fail=reject),r=rig({discover:async()=>{await gate;return []}});await r.send('喜欢Band');await r.send('好啊');fail(new Error('offline'));await r.hub.drain();assert.equal(r.store.getPendingSuggestion(),null);assert.equal(r.store.getNowPlaying(),null);
});
test('真实分类接口不依赖歌手白名单，低置信和无效意图不触发播放',async()=>{
 for(let i=0;i<24;i++){const name='未登记艺人-'+i+'-Á';const result=await classifyIntent('最近迷上'+name,{requestJson:async()=>classification(name)});assert.equal(result.intent,'MUSIC_CHAT');assert.equal(result.entities.artists[0],name)}
 const negative=await classifyIntent('我不喜欢Band，别换歌',{requestJson:async()=>classification('Band','neutral')});assert.equal(negative.entities.sentiment,'negative');
 const result=await classifyIntent('放某首歌',{requestJson:async()=>({...classification('X'),confidence:.2,explicit_play:true})});assert.equal(result.intent,'CHAT');
});
test('偏好必须有原话证据，重复提及才晋升且删除后不会被旧信号复活',()=>{
 const r=rig(),store=r.store;let m=store.addMessage({role:'user',text:'我喜欢Band'});assert.equal(store.recordMusicSignal({name:'Invented',sentiment:'positive',sourceId:m.id}),false);store.recordMusicSignal({name:'Band',sentiment:'positive',sourceId:m.id});assert.equal(store.listPersonalMemory({}).items.length,0);
 m=store.addMessage({role:'user',text:'最近喜欢Band'});store.recordMusicSignal({name:'Band',sentiment:'positive',sourceId:m.id});const fact=store.listPersonalMemory({}).items[0];assert.equal(fact.value,'Band');store.deletePersonalMemory({id:fact.id,revision:store.getMemoryRevision()});assert.equal(store.getMusicSignals().length,0);
 m=store.addMessage({role:'user',text:'不要记住我喜欢Band'});assert.equal(store.recordMusicSignal({name:'Band',sentiment:'positive',sourceId:m.id}),false);
});
