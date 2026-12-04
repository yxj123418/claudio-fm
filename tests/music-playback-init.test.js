import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {createPlaybackBootstrap} from '../server/ncm-bootstrap.js';
import {createNcmClient} from '../server/ncm-service.js';
import {retryMusicPlayback,describeMusicFailure} from '../pwa/music-playback.js';

function harness({cached,failures=0,invalidSignature=false,key={publicKey:Buffer.alloc(32,1).toString('base64'),version:'fixture-1',nextUpdateTime:Date.now()+3600000}}={}) {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'claudio-key-test-'));
  const keyPath=path.join(dir,'xeapi_public_key');
  if(cached!==undefined)fs.writeFileSync(keyPath,JSON.stringify(cached));
  const calls={fetch:[],transport:[],params:[],events:[]};
  const load=id=>{
    if(id.endsWith('/util/crypto.js'))return {xeapiSign:(stamp,nonce)=>stamp+':'+nonce,xeapiDecryptPublicKey:JSON.parse};
    if(id.endsWith('/util/config.json'))return {APP_CONF:{apiDomain:'https://interface.music.163.com'}};
    if(id.endsWith('/util/request.js'))return async(uri,data,options)=>{
      calls.events.push('transport');calls.transport.push({uri,data,options});
      if(uri==='song_url_v1')assert.ok(JSON.parse(fs.readFileSync(keyPath,'utf8')).publicKey,'播放器调用前公钥必须已经存在');
      return {status:200,body:{code:200,data:[{url:'https://m7.music.126.net/fixture.mp3'}]}};
    };
    if(id.includes('/module/'))return async(params,request)=>{calls.params.push(params);return request(path.basename(id,'.js'),params,{})};
    throw new Error('unexpected module: '+id);
  };
  const fetchImpl=async(url,options)=>{
    calls.events.push('key');calls.fetch.push({url,options});
    if(calls.fetch.length<=failures)throw new Error('offline');
    const nonce=new URLSearchParams(options.body).get('nonce');
    return new Response(JSON.stringify({code:200,data:{timestamp:'server',signature:invalidSignature?'wrong':'server:'+nonce,encryptedData:JSON.stringify(key)}}),{headers:{'Content-Type':'application/json'}});
  };
  const bootstrap=createPlaybackBootstrap({keyPath,load,fetchImpl});
  return {dir,keyPath,key,calls,bootstrap,client:createNcmClient({load,bootstrap,runtimeDir:dir})};
}

test('全新安装无公钥时先初始化再取播放地址，兼容没有 sk 的 CSR 响应',async()=>{
 const h=harness();assert.equal(fs.existsSync(h.keyPath),false);
 const result=await h.client.request('song_url_v1',{id:'1360515268',cookie:'MUSIC_U=fixture-session'});
 assert.equal(result.code,200);assert.deepEqual(h.calls.events,['key','transport']);
 assert.deepEqual(JSON.parse(fs.readFileSync(h.keyPath,'utf8')),h.key);
 assert.equal(h.calls.params[0].cookie,'MUSIC_U=fixture-session');
 assert.equal(h.calls.params[0].unblock,'false');assert.equal(h.calls.params[0].randomCNIP,false);
});
test('并发播放只初始化一次，不携带账号凭据调用公钥接口',async()=>{
 const h=harness();await Promise.all(Array.from({length:6},()=>h.client.request('song_url_v1',{id:'1360515268',cookie:'MUSIC_U=fixture-session'})));
 assert.equal(h.calls.fetch.length,1);assert.equal(h.calls.transport.length,6);
 const request=h.calls.fetch[0];assert.equal(request.url,'https://interface.music.163.com/api/bsr/sk/get');
 assert.equal(request.options.method,'POST');assert.ok(request.options.signal instanceof AbortSignal);
 assert.equal(Object.keys(request.options.headers).some(x=>/cookie|authorization/i.test(x)),false);
 assert.doesNotMatch(request.options.body,/fixture-session|MUSIC_U/);
});
test('首次联网失败不会永久缓存失败，点击重试能够重新初始化',async()=>{
 const h=harness({failures:1});await assert.rejects(h.client.request('song_url_v1',{id:'1'}),/无需重新扫码/);
 assert.equal(h.calls.transport.length,0);assert.equal(fs.existsSync(h.keyPath),false);
 await h.client.request('song_url_v1',{id:'1'});assert.equal(h.calls.fetch.length,2);assert.equal(h.calls.transport.length,1);
});
test('仅格式有效的既有公钥能作为离线回退，损坏缓存不冒充成功',async()=>{
 const key={publicKey:Buffer.alloc(32,2).toString('base64'),version:'cached'};
 const good=harness({cached:key,failures:1});await good.client.request('song_url_v1',{id:'1'});assert.equal(good.calls.transport.length,1);
 const bad=harness({cached:{version:'broken'},failures:1});await assert.rejects(bad.client.request('song_url_v1',{id:'1'}),/初始化失败/);assert.equal(bad.calls.transport.length,0);
});
test('签名无效或缺失必要公钥字段时拒绝初始化，不写入坏缓存',async()=>{
 for(const options of [{invalidSignature:true},{key:{version:'bad',publicKey:'short'}},{key:{publicKey:Buffer.alloc(32).toString('base64')}}]){
  const h=harness(options);await assert.rejects(h.client.request('song_url_v1',{id:'1'}),/初始化失败/);assert.equal(h.calls.transport.length,0);assert.equal(fs.existsSync(h.keyPath),false);
 }
});
test('搜索和扫码不依赖播放握手，端点白名单与禁止解锁继续有效',async()=>{
 const h=harness();await h.client.request('cloudsearch',{keywords:'处处吻'});await h.client.request('login_qr_key');assert.equal(h.calls.fetch.length,0);
 await assert.rejects(h.client.request('unblock',{}),/不支持/);assert.equal(h.calls.fetch.length,0);
 await h.client.request('song_url_v1',{id:'1',unblock:'true'});assert.equal(h.calls.params.at(-1).unblock,'false');
});
test('发生媒体错误后点击播放会先 load 再 play，而普通恢复不重载',async()=>{
 const calls=[];const audio={error:{code:4},load(){calls.push('load');this.error=null},async play(){calls.push('play')}};
 await retryMusicPlayback(audio);assert.deepEqual(calls,['load','play']);calls.length=0;await retryMusicPlayback(audio);assert.deepEqual(calls,['play']);
});
test('播放错误展示后端原因，避免把服务初始化问题说成未登录',async()=>{
 let received;
 const message=await describeMusicFailure('/api/music/stream/ncm/1360515268',async(url,options)=>{received={url,options};return new Response(JSON.stringify({error:'网易云播放服务初始化失败，请稍后重试；无需重新扫码'}),{status:502,headers:{'Content-Type':'application/json'}})});
 assert.match(message,/初始化失败/);assert.match(message,/无需重新扫码/);assert.equal(received.options.headers.Range,'bytes=0-15');
});
test('错误检查恢复成功会释放音频流，并提醒重试而不自动换歌',async()=>{
 let canceled=false;const body=new ReadableStream({pull(){},cancel(){canceled=true}});
 const message=await describeMusicFailure('/api/music/stream/ncm/1',async()=>new Response(body));assert.equal(canceled,true);assert.match(message,/连接已恢复/);
});
test('非网易云或任意外部 URL 不触发额外音频请求',async()=>{
 for(const url of ['/music/test.wav','https://example.com/file','/api/music/stream/ncm/1?url=external']){
  const message=await describeMusicFailure(url,()=>{throw new Error('unexpected network')});assert.match(message,/加载失败/);
 }
});

test('暂停与预取回调不能覆盖媒体加载错误提示',()=>{
 const app=fs.readFileSync(new URL('../pwa/radio-runtime.js',import.meta.url),'utf8');
 assert.match(app,/if\(currentTrack&&!musicAudio.error\)trackStatus.textContent='已暂停'/);
 assert.match(app,/if\(!musicAudio.paused&&!musicAudio.error\)trackStatus.textContent = '播放中 · 下一首已就绪'/);
});
