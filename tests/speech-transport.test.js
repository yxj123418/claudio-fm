import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import http from 'node:http';import net from 'node:net';
import {normalizeSpeechProxy,createSpeechTransport} from '../server/speech-transport.js';
test('proxy configuration is explicit and rejects credentials, unsupported protocols and config injection',()=>{
 assert.equal(normalizeSpeechProxy(''),'');assert.equal(normalizeSpeechProxy(' http://127.0.0.1:12450/ '),'http://127.0.0.1:12450');
 for(const value of ['file:///tmp/a','socks5://127.0.0.1:1','http://name:secret@localhost:7890','http://localhost/a','http://localhost?q=1','http://localhost#fragment','http://local\nhost','http://localhost\n','http://local\thost'])assert.throws(()=>normalizeSpeechProxy(value));
});
test('a service-specific reusable dispatcher does not change global network routing',async()=>{
 let settings={proxyUrl:''},created=0,closed=0,direct=0,proxied=0;const headers={Authorization:'Bearer fixture'};
 const transport=createSpeechTransport({getSettings:()=>settings,createAgent:()=>{created++;return {close:async()=>{closed++;}};},directFetch:async(url,options)=>{direct++;assert.equal(options.dispatcher,undefined);return 'direct';},proxyFetch:async(url,options)=>{proxied++;assert.ok(options.dispatcher);assert.equal(options.headers,headers);return 'proxy';}});
 assert.equal(await transport.fetch('https://original.example',{headers}),'direct');assert.equal(created,0);
 settings.proxyUrl='http://127.0.0.1:12450';for(let i=0;i<3;i++)assert.equal(await transport.fetch('https://original.example',{headers}),'proxy');assert.equal(created,1);
 settings.proxyUrl='';await transport.fetch('https://original.example',{headers});assert.equal(closed,1);assert.equal(direct,2);assert.equal(proxied,3);await transport.close();
});
test('real local HTTP proxy routes streamed audio and reports failure without changing route',async()=>{
 let auth='',proxyRequests=0;const sockets=new Set();
 const origin=http.createServer((req,res)=>{auth=req.headers.authorization;res.writeHead(200,{'content-type':'audio/mpeg'});res.write(Buffer.from('ID3'));setTimeout(()=>res.end(Buffer.alloc(48)),15);});
 const proxy=http.createServer((req,res)=>{proxyRequests++;const u=new URL(req.url);const upstream=http.request(u,{method:req.method,headers:req.headers},r=>{res.writeHead(r.statusCode,r.headers);r.pipe(res);});req.pipe(upstream);});
 proxy.on('connect',(req,client,head)=>{proxyRequests++;assert.equal(req.headers.authorization,undefined,'target credentials must not be sent as CONNECT headers');const u=new URL('http://'+req.url);const upstream=net.connect(Number(u.port),u.hostname,()=>{client.write('HTTP/1.1 200 Connection Established\r\n\r\n');if(head.length)upstream.write(head);client.pipe(upstream);upstream.pipe(client);});sockets.add(client);sockets.add(upstream);client.on('error',()=>{});upstream.on('error',()=>{});});
 await new Promise(r=>origin.listen(0,'127.0.0.1',r));await new Promise(r=>proxy.listen(0,'127.0.0.1',r));
 const transport=createSpeechTransport({getSettings:()=>({proxyUrl:'http://127.0.0.1:'+proxy.address().port})});
 try{const response=await transport.fetch('http://127.0.0.1:'+origin.address().port+'/tts',{headers:{Authorization:'Bearer fixture-only'}});const bytes=Buffer.from(await response.arrayBuffer());assert.equal(bytes.subarray(0,3).toString(),'ID3');assert.equal(bytes.length,51);assert.equal(auth,'Bearer fixture-only');assert.ok(proxyRequests>0);}finally{await transport.close();for(const s of sockets)s.destroy();origin.closeAllConnections();proxy.closeAllConnections();await Promise.all([new Promise(r=>origin.close(r)),new Promise(r=>proxy.close(r))]);}
});
test('invalid speech proxy does not partially mutate saved credentials; user choices persist',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'claudio-proxy-config-'));process.env.CLAUDIO_DATA_DIR=root;process.env.CLAUDIO_ENV_PATH=path.join(root,'.env');
 const {config,updateRuntimeConfig,getPublicConfig}=await import('../server/config.js');const key=config.fish.apiKey;
 assert.equal(config.fish.proxyUrl,'');assert.equal(config.fish.localFallback,false);
 assert.throws(()=>updateRuntimeConfig({fish:{apiKey:'do-not-save',proxyUrl:'http://username:password@proxy'}}));assert.equal(config.fish.apiKey,key);
 assert.throws(()=>updateRuntimeConfig({fish:{apiKey:'do-not-save',localFallback:'true'}}),error=>error.status===400);assert.equal(config.fish.apiKey,key);assert.equal(fs.existsSync(path.join(root,'.env')),false);
 updateRuntimeConfig({fish:{proxyUrl:'http://127.0.0.1:12450',localFallback:false}});assert.equal(getPublicConfig().fish.proxyUrl,'http://127.0.0.1:12450');assert.match(fs.readFileSync(path.join(root,'.env'),'utf8'),/FISH_PROXY_URL=http:\/\/127\.0\.0\.1:12450/);assert.match(fs.readFileSync(path.join(root,'.env'),'utf8'),/FISH_LOCAL_FALLBACK=false/);
});

test('transport preserves network retry identity and caller cancellation',async()=>{
 const original=new TypeError('fixture network error');
 const transport=createSpeechTransport({directFetch:async()=>{throw original;}});
 await assert.rejects(transport.fetch('https://fixture.invalid'),error=>error instanceof TypeError&&error.code==='speech_network_unavailable'&&error.cause===original);
 const controller=new AbortController();const reason=new Error('caller cancelled');controller.abort(reason);
 await assert.rejects(transport.fetch('https://fixture.invalid',{signal:controller.signal}),error=>error===reason);
 await transport.close();
});
