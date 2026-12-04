import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';import path from 'node:path';import fs from 'node:fs';
const root=fs.mkdtempSync(path.join(os.tmpdir(),'claudio-agent-network-'));
process.env.CLAUDIO_DATA_DIR=root;process.env.CLAUDIO_ENV_PATH=path.join(root,'absent.env');
const {config}=await import('../server/config.js');config.deepseek.apiKey='fixture';
const {requestToolTurn}=await import('../server/deepseek.js');
const response=()=>new Response('data: '+JSON.stringify({choices:[{delta:{content:'{}'},finish_reason:'stop'}]})+'\n\ndata: [DONE]\n\n',{headers:{'content-type':'text/event-stream'}});
test('LLM transport may retry once before a response, without replaying streamed content',async()=>{
 let calls=0;const r=await requestToolTurn({messages:[],fetchImpl:async()=>{if(++calls===1)throw new TypeError('connect failed');return response();}});assert.equal(calls,2);assert.equal(r.content,'{}');
});
test('LLM transport retries are bounded and return a user-facing structured error',async()=>{
 let calls=0;await assert.rejects(requestToolTurn({messages:[],fetchImpl:async()=>{calls++;throw new TypeError('connect failed');}}),e=>e.code==='ai_network_error'&&!e.message.includes('fetch failed'));assert.equal(calls,2);
});
test('cancelled requests do not retry and HTTP failures are not hidden as success',async()=>{
 const controller=new AbortController();controller.abort();let calls=0;
 await assert.rejects(requestToolTurn({messages:[],signal:controller.signal,fetchImpl:async()=>{calls++;throw controller.signal.reason;}}),e=>e.code==='ai_request_cancelled');assert.equal(calls,1);
 calls=0;await assert.rejects(requestToolTurn({messages:[],fetchImpl:async()=>{calls++;return new Response('',{status:401});}}),e=>e.code==='ai_http_error');assert.equal(calls,1);
});
