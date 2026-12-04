import {mockNativeAgent,nativeTools,nativeSay,nativeResults,musicPlan} from './helpers/react-fixture.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'claudio-tools-test-'));
process.env.CLAUDIO_DATA_DIR=dir;process.env.CLAUDIO_ENV_PATH=path.join(dir,'.env');process.env.STATE_DB_PATH=path.join(dir,'state.json');
const {ToolRegistry}=await import('../server/tools/registry.js');
const {tools,createTools}=await import('../server/tools/index.js');
const {state,StateStore}=await import('../server/state.js');
const {config}=await import('../server/config.js');
const {chatWithTools}=await import('../server/deepseek.js');
const {readToolStream}=await import('../server/llm-stream.js');
const {normalizeClassification,enforceIntent}=await import('../server/intent.js');
const {createServer}=await import('../server/index.js');
const {ncmClient}=await import('../server/ncm-service.js');
const {memoryLearning}=await import('../server/memory-learning.js');
const {intentRouter}=await import('../server/router.js');
const {reloadContext,getEnvironmentSnapshot}=await import('../server/context.js');
const {traceSnapshot}=await import('../server/perf.js');
const nativeFetch=globalThis.fetch;
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const song=(id=1,artist='草东没有派对',name='山海')=>({id,name,ar:[{id:77,name:artist}],al:{name:'专辑',picUrl:'https://p1.music.126.net/cover.jpg'},dt:210000});
const track=(id=1)=>({id:'ncm:'+id,title:'原曲'+id,artist:'原歌手',source:'ncm',url:'/api/music/stream/ncm/'+id});
const label=(intent,artists=[],tracks=[],keywords=[])=>({intent,confidence:.96,entities:{artists,tracks,playlist_keywords:keywords,mood:'',scene:'',sentiment:'positive'},explicit_play:['SEARCH','RECOMMEND'].includes(intent)});
const sse=events=>new Response(events.map(d=>'data: '+JSON.stringify({choices:[{delta:d}]})+'\n\n').join('')+'data: [DONE]\n\n',{headers:{'content-type':'text/event-stream'}});

test('注册中心校验、未知工具、异常和超时隔离；超时后的副作用被信号阻止',async()=>{
 const logs=[],registry=new ToolRegistry({logger:s=>logs.push(s)});let ran=0,late=false;
 registry.register({name:'test',description:'test',parameters:{type:'object',properties:{n:{type:'integer',minimum:1,maximum:2}},required:['n'],additionalProperties:false},timeoutMs:20,execute:async(args,ctx)=>{ran++;await sleep(35);if(!ctx.signal.aborted)late=true;return {ok:true,data:args};}});
 assert.equal((await registry.run('missing')).error.code,'unknown_tool');
 for(const args of [{},{n:'1'},{n:3},{n:1,extra:2},JSON.parse('{"n":1,"__proto__":{}}')])assert.equal((await registry.run('test',args)).error.code,'invalid_arguments');
 assert.equal(ran,0);assert.equal((await registry.run('test',{n:1})).ok,false);await sleep(40);assert.equal(late,false);
 assert.match(logs.at(-1),/ok=false/);assert.throws(()=>registry.register(registry.get('test')));
 registry.register({name:'throws',description:'test',parameters:{type:'object'},timeoutMs:20,execute(){throw new Error('secret must not leak');}});
 assert.equal((await registry.run('throws')).error.code,'tool_error');assert.ok(!JSON.stringify(logs).includes('secret'));
 assert.equal(registry.toOpenAITools(['test'])[0].function.name,'test');
});

test('原生SSE按index组合交错tool_calls和碎片JSON；兼容非流式渠道',async()=>{
 const response=sse([{tool_calls:[{index:0,id:'a',function:{name:'get_user_',arguments:'{'}},{index:1,id:'b',function:{name:'get_env_snapshot',arguments:'{}'}}]}, {tool_calls:[{index:0,function:{name:'profile',arguments:'}'}}],reasoning_content:'internal'}]);
 const message=await readToolStream(response);assert.equal(message.tool_calls[0].function.name,'get_user_profile');assert.equal(message.tool_calls[0].function.arguments,'{}');assert.equal(message.tool_calls[1].id,'b');assert.equal(message.reasoning_content,'internal');
 assert.equal((await readToolStream(Response.json({choices:[{message:{content:'answer'}}]}))).content,'answer');
});

test('查询意图不被点歌规则覆盖，正常点歌仍为SEARCH',()=>{
 for(const input of ['我档案里记了哪些雷区？','查查草东在网易云最火的几首歌','网易云最近有什么深夜爵士歌单？'])assert.equal(enforceIntent(normalizeClassification(label('QUERY')),input).intent,'QUERY');
 assert.equal(enforceIntent(normalizeClassification(label('SEARCH',['陈奕迅'],['富士山下'])),'放陈奕迅的富士山下').intent,'SEARCH');
});

test('网易云工具真实适配器：歌手热门/歌单详情/版权/非法参数；缓存环境不请求网络',async t=>{
 const calls=[];t.mock.method(ncmClient,'request',async(name,p)=>{calls.push({name,p});if(name==='cloudsearch')return p.type===100?{result:{artists:[{id:77,name:'草东没有派对'}]}}:p.type===1000?{result:{playlists:[{id:88,name:'深夜爵士'}]}}:{result:{songs:[song()]}};if(name==='artist_top_song')return {songs:[song()]};if(name==='playlist_detail')return {playlist:{tracks:[song()]}};if(name==='song_url_v1')return {data:[{url:'https://m1.music.126.net/fixture.mp3',code:200}]};return {};});
 t.mock.method(globalThis,'fetch',async()=>new Response('ID3-audio',{headers:{'content-type':'audio/mpeg'}}));
 const top=await tools.run('get_artist_top_songs',{artist:'草东没有派对',limit:2});assert.equal(top.ok,true);assert.equal(top.data[0].duration,210);assert.ok(top.data[0].cover);assert.ok(calls.some(c=>c.name==='artist_top_song'));
 const playlist=await tools.run('search_playlist',{keyword:'深夜爵士',limit:4},{playlists:{collections:[]}});assert.equal(playlist.ok,true);assert.equal(playlist.data.title,'深夜爵士');assert.ok(calls.some(c=>c.p.type===1000));
 const saved=await tools.run('search_playlist',{keyword:'用户歌单',limit:2},{playlists:{collections:[{name:'用户歌单',tracks:[{title:'山海',artist:'草东没有派对'}]}]}});assert.equal(saved.data.source,'saved');
 const before=calls.length;assert.equal((await tools.run('search_music',{})).error.code,'invalid_arguments');assert.equal(calls.length,before);
 t.mock.method(ncmClient,'request',async(name)=>name==='song_url_v1'?{data:[{url:null}]}:{result:{songs:[song()]}});assert.equal((await tools.run('search_music',{query:'山海'})).ok,false);
 t.mock.method(globalThis,'fetch',()=>{throw Error('环境快照不应请求网络');});const env=await tools.run('get_env_snapshot',{timezone:'Asia/Shanghai'});assert.equal(env.ok,true);assert.equal(env.data.timezone,'Asia/Shanghai');
});

test('偏好工具沿用可删除事实，不复活已删除档案；拒绝无用户证据的写入',async()=>{
 const store=new StateStore(path.join(dir,'preferences.json')),registry=createTools({store,environment:getEnvironmentSnapshot});
 const message=store.addMessage({role:'user',text:'我不喜欢重金属'});
 assert.equal((await registry.run('update_user_preference',{genre:'重金属',sentiment:'negative'},{message})).data.recorded,true);
 assert.deepEqual((await registry.run('get_user_profile')).data.dislikes.exclude_genres,['重金属']);
 store.deletePersonalMemory({all:true,revision:store.getMemoryRevision()});assert.deepEqual((await registry.run('get_user_profile')).data.dislikes.exclude_genres,[]);
 assert.equal((await registry.run('update_user_preference',{artist:'某人',sentiment:'positive'})).ok,false);
});

test('Function Calling白名单、错误工具结果回传、并发执行和最多三轮',async()=>{
 Object.assign(config.deepseek,{channel:'custom',apiBase:'http://fixture.local/v1',apiKey:'fixture',model:'fixture-chat'});
 const registry=new ToolRegistry({logger:()=>{}});let active=0,peak=0,requests=0;
 for(const name of ['one','two'])registry.register({name,description:name,parameters:{type:'object',properties:{},additionalProperties:false},timeoutMs:100,async execute(){active++;peak=Math.max(peak,active);await sleep(10);active--;return {ok:true,data:name};}});
 const result=await chatWithTools({messages:[{role:'user',content:'query'}],toolNames:['one','two'],registry,fetchImpl:async(_,options)=>{
   const body=JSON.parse(options.body);assert.equal(body.tools.length,2);requests++;
   if(requests===1){assert.equal(body.tool_choice,'auto');return sse([{tool_calls:[{index:0,id:'a',function:{name:'one',arguments:'{}'}},{index:1,id:'b',function:{name:'two',arguments:'{}'}}]}]);}
   assert.equal(body.messages.filter(m=>m.role==='tool').length,2);return sse([{content:'已查到真实结果。'}]);
 }});assert.equal(result.say,'已查到真实结果。');assert.equal(peak,2);
 requests=0;const forbidden=await chatWithTools({messages:[],toolNames:['one'],registry,fetchImpl:async()=>++requests===1?sse([{tool_calls:[{index:0,id:'c',function:{name:'control_player',arguments:'{"action":"next"}'}}]}]):sse([{content:'未执行播控。'}])});assert.equal(forbidden.toolResults[0].error.code,'forbidden_tool');
 requests=0;await chatWithTools({messages:[],toolNames:['one'],registry,fetchImpl:async()=>{requests++;return sse([{tool_calls:[{index:0,id:'c'+requests,function:{name:'one',arguments:'{}'}}]}]);}});assert.equal(requests,3);
});

test('HTTP/WS统一工具链：播控、歌单探索、偏好查询、完整权限和超时',async t=>{
 const {createServer}=await import('../server/index.js'),{state,StateStore}=await import('../server/state.js'),{config}=await import('../server/config.js'),{tools}=await import('../server/tools/index.js'),{ncmClient}=await import('../server/ncm-service.js');
 state.data=new StateStore(path.join(dir,'native-e2e.json')).data;state.updateOnboarding({status:'skipped'});state.updatePrefs({quietRadio:true});
 Object.assign(config.deepseek,{channel:'custom',apiBase:'http://tools.fixture/v1',apiKey:'fixture'});config.fish.apiKey='';
 let mode='ok',plan=musicPlan({query:'主题歌单',mode:'stage',tool:'netease_search_playlists'});const seen=[];
 t.mock.method(ncmClient,'request',async(name,p)=>{seen.push(name);if(mode==='timeout')return new Promise(()=>{});if(['cloudsearch','search'].includes(name))return p.type===1000?{result:{playlists:[{id:88,name:'主题歌单'}]}}:{result:{songs:[{id:12,name:'曲目',ar:[{name:'音乐人'}],dt:180000}]}};if(name==='playlist_detail')return {playlist:{name:'主题歌单',tracks:[{id:12,name:'曲目',ar:[{name:'音乐人'}],dt:180000}]}};if(name==='song_url_v1')return {data:[{url:mode==='denied'?null:'https://m1.music.126.net/a.mp3',code:mode==='denied'?-110:200}]};return {};});
 const requests=mockNativeAgent(t,{respond:b=>plan(b)}),server=createServer();await new Promise(r=>server.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+server.address().port;
 t.after(async()=>{server.closeAllConnections();await new Promise(r=>server.close(r));});
 const chat=async message=>(await nativeFetch(base+'/api/chat',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({message})})).json();
 state.setNowPlaying(track(99));state.setQueue([track(98)]);await chat('下一首');assert.equal(requests.length,0);assert.equal(state.getNowPlaying().id,'ncm:98');
 const current=state.getNowPlaying().id;const discovery=await chat('探索主题歌单');assert.ok(discovery.toolResults.some(r=>r.name==='netease_search_playlists'&&r.ok));assert.ok(seen.includes('playlist_detail'));assert.equal(state.getNowPlaying().id,current);
 const before=requests.length;await chat('确认播放');assert.equal(requests.length,before);assert.equal(state.getQueue()[0].id,'ncm:12');
 const evidence=state.addMessage({role:'user',text:'我不喜欢重金属'});await tools.run('update_user_preference',{genre:'重金属',sentiment:'negative'},{message:evidence});
 plan=b=>nativeResults(b).length?nativeSay('你的雷区是重金属。'):nativeTools(['get_user_profile',{}]);const query=await chat('我有哪些音乐偏好？');assert.match(query.message.text,/重金属/);assert.ok(query.toolResults[0].data.dislikes.exclude_genres.includes('重金属'));assert.equal(state.getNowPlaying().id,current);
 mode='denied';plan=musicPlan({query:'需要权限的录音',mode:'replace',args:{excludeRecent:false}});const denied=await chat('播放新录音');assert.equal(denied.musicSearch.found,false);assert.equal(denied.musicSearch.error,'permission_denied');assert.equal(state.getNowPlaying().id,current);
 mode='timeout';const timed=await tools.run('netease_search_tracks',{query:'超时'},{timeoutMs:25});assert.equal(timed.ok,false);assert.equal(timed.error.code,'search_timeout');
 assert.equal((await nativeFetch(base+'/api/music/stream/audius/retired')).status,404);
});
