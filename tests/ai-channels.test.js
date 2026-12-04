import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import {createAiSettings, applyAiPatch, publicAiSettings, normalizeApiBase, chatCompletionsUrl, aiEnvLines} from '../server/ai-channels.js';

test('官方渠道默认 deepseek-flash，地址固定，兼容旧显式配置', () => {
  const initial=createAiSettings();
  assert.equal(initial.channel,'official');assert.equal(initial.model,'deepseek-flash');assert.equal(initial.apiBase,'https://api.deepseek.com');
  assert.equal(createAiSettings({DEEPSEEK_MODEL:'user-selected-model'}).model,'user-selected-model');
  assert.equal(createAiSettings({DEEPSEEK_API_BASE:'https://gateway.example/v1',DEEPSEEK_MODEL:'custom-model'}).channel,'custom');
  assert.equal(applyAiPatch(initial,{apiBase:'https://untrusted.example'}).apiBase,'https://api.deepseek.com');
});

test('渠道密钥隔离，切换不丢失各自模型和密钥', () => {
  const official=createAiSettings({DEEPSEEK_OFFICIAL_API_KEY:'official-test-secret'});
  const custom=applyAiPatch(official,{channel:'custom',apiBase:'https://gateway.example/v1',model:'gateway-model'});
  assert.equal(custom.apiKey,'');assert.equal(official.channel,'official');
  const saved=applyAiPatch(custom,{apiKey:'custom-test-secret'});
  const back=applyAiPatch(saved,{channel:'official'});
  assert.equal(back.apiKey,'official-test-secret');assert.equal(back.model,'deepseek-flash');
  assert.equal(applyAiPatch(back,{channel:'custom'}).apiKey,'custom-test-secret');
  const publicView=JSON.stringify(publicAiSettings(back,()=> 'masked'));
  assert.ok(!publicView.includes('official-test-secret')&&!publicView.includes('custom-test-secret'));
});

test('一次保存保留两个渠道的编辑，不把空密钥覆盖成丢失', () => {
  const next=applyAiPatch(createAiSettings(),{channel:'official',profiles:{official:{apiKey:'official-test',model:'official-choice'},custom:{apiKey:'custom-test',apiBase:'https://gateway.example/v1',model:'custom-choice'}}});
  const switched=applyAiPatch(next,{channel:'custom',apiKey:''});
  assert.equal(switched.model,'custom-choice');assert.equal(switched.apiKey,'custom-test');assert.equal(next.model,'official-choice');
});

test('兼容基地址或完整 chat/completions 地址，不重复拼接路径', () => {
  assert.equal(normalizeApiBase(' https://gateway.example/api/v1/chat/completions/ '),'https://gateway.example/api/v1');
  assert.equal(chatCompletionsUrl('http://127.0.0.1:11434/v1/'),'http://127.0.0.1:11434/v1/chat/completions');
});

test('无效自定义配置返回可定位的 400 错误且不破坏原配置', () => {
  const original=createAiSettings();
  for(const url of ['file:///x','javascript:alert(1)','https://user:pass@example.com/v1','https://example.com/v1?key=secret'])assert.throws(()=>normalizeApiBase(url),err=>err.status===400);
  assert.throws(()=>applyAiPatch(original,{channel:'custom'}),err=>err.status===400&&err.field==='deepseek.apiBase');
  assert.throws(()=>applyAiPatch(original,{apiKey:'test\nINJECT=value'}),err=>err.status===400);
  assert.equal(original.channel,'official');assert.equal(original.apiKey,'');
});

test('渠道配置持久化后正确恢复，默认渠道仍是官方', () => {
  const state=applyAiPatch(createAiSettings({DEEPSEEK_OFFICIAL_API_KEY:'official-test'}),{channel:'custom',apiBase:'https://gateway.example/v1',model:'proxy-model',apiKey:'custom-test'});
  const env=Object.fromEntries(aiEnvLines(state).map(line=>{const i=line.indexOf('=');return [line.slice(0,i),line.slice(i+1)]}));
  const restored=createAiSettings(env);
  assert.equal(restored.channel,'custom');assert.equal(restored.apiKey,'custom-test');
  assert.equal(applyAiPatch(restored,{channel:'official'}).apiKey,'official-test');
});

test('自定义 OpenAI 兼容渠道通过真实 HTTP 请求调用，使用其地址/密钥/模型', async t => {
  process.env.CLAUDIO_DATA_DIR=fs.mkdtempSync(path.join(os.tmpdir(),'claudio-channel-test-'));
  process.env.CLAUDIO_ENV_PATH=path.join(process.env.CLAUDIO_DATA_DIR,'.env');
  const {config}=await import('../server/config.js');
  const {computeWithDeepSeek}=await import('../server/deepseek.js');
  const previous=config.deepseek;t.after(()=>{config.deepseek=previous});
  let received;
  const gateway=http.createServer(async(req,res)=>{let body='';for await(const chunk of req)body+=chunk;received={url:req.url,authorization:req.headers.authorization,body:JSON.parse(body)};res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify({choices:[{message:{content:JSON.stringify({say:'本地接口契约验证成功',play:[],reason:'test'})}}]}))});
  await new Promise(resolve=>gateway.listen(0,'127.0.0.1',resolve));
  t.after(async()=>{gateway.closeAllConnections();await new Promise(resolve=>gateway.close(resolve))});
  config.deepseek=applyAiPatch(createAiSettings({DEEPSEEK_OFFICIAL_API_KEY:'must-not-leak'}),{channel:'custom',apiBase:`http://127.0.0.1:${gateway.address().port}/proxy/v1/chat/completions`,model:'custom-model-id',apiKey:'local-fixture-key'});
  const result=await computeWithDeepSeek({systemPrompt:'Return JSON',userPrompt:'Test'});
  assert.equal(result.say,'本地接口契约验证成功');assert.equal(received.url,'/proxy/v1/chat/completions');
  assert.equal(received.authorization,'Bearer local-fixture-key');assert.equal(received.body.model,'custom-model-id');
  assert.equal(received.body.messages.length,2);assert.equal(received.body.response_format,undefined);assert.equal(received.body.temperature,undefined);
  config.deepseek=applyAiPatch(createAiSettings({DEEPSEEK_OFFICIAL_API_KEY:'must-not-leak'}),{channel:'custom',apiBase:`http://127.0.0.1:${gateway.address().port}/v1`,model:'local-no-auth'});
  assert.equal(publicAiSettings(config.deepseek,()=> 'masked').configured,true);
  assert.equal(publicAiSettings(config.deepseek,()=> 'masked').hasApiKey,false);
  assert.equal((await computeWithDeepSeek({systemPrompt:'Return JSON',userPrompt:'No auth'})).say,'本地接口契约验证成功');
  assert.equal(received.authorization,undefined);
  assert.equal(received.body.model,'local-no-auth');
});

test('官方渠道使用默认模型与 JSON 输出，不支持 JSON 时按契约重试', async t => {
  const {config}=await import('../server/config.js');
  const {computeWithDeepSeek}=await import('../server/deepseek.js');
  const previous=config.deepseek;t.after(()=>{config.deepseek=previous});
  config.deepseek=createAiSettings({DEEPSEEK_OFFICIAL_API_KEY:'official-fixture'});
  const requests=[];
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    requests.push({url,options,body:JSON.parse(options.body)});
    if(requests.length===1)return new Response('unsupported response_format',{status:400});
    return new Response(JSON.stringify({choices:[{message:{content:'{"say":"官方契约测试","play":[],"reason":"test"}'}}]}));
  });
  const reply=await computeWithDeepSeek({systemPrompt:'JSON',userPrompt:'Test'});
  assert.equal(reply.say,'官方契约测试');assert.equal(requests.length,2);
  assert.equal(requests[0].url,'https://api.deepseek.com/chat/completions');
  assert.equal(requests[0].body.model,'deepseek-flash');
  assert.equal(requests[0].options.headers.Authorization,'Bearer official-fixture');
  assert.deepEqual(requests[0].body.response_format,{type:'json_object'});
  assert.equal(requests[1].body.response_format,undefined);
});
