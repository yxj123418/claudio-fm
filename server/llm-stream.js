// Incremental SSE/JSON decoder. Only top-level say is exposed; actions stay server-validated.
export function partialSay(raw){
  let depth=0;
  for(let i=0;i<raw.length;i++){
    const ch=raw[i];if(ch==='{'){depth++;continue}if(ch==='}'){depth--;continue}if(ch!=='"')continue;
    const start=i++;let escaped=false;
    while(i<raw.length){if(!escaped&&raw[i]==='"')break;if(!escaped&&raw[i]==='\\')escaped=true;else escaped=false;i++}
    if(i>=raw.length)return null;
    if(depth!==1)continue;
    let key;try{key=JSON.parse(raw.slice(start,i+1))}catch{continue}
    let j=i+1;while(/\s/.test(raw[j]||'')&&j<raw.length)j++;
    if(key!=='say'||raw[j]!==':')continue;j++;while(j<raw.length&&/\s/.test(raw[j]))j++;if(raw[j]!=='"')return null;
    let text='',end=false;
    for(j++;j<raw.length;j++){
      const c=raw[j];if(c==='"'){end=true;break}
      if(c==='\\'){const next=raw[++j];if(next===undefined)break;if(next==='u'){const hex=raw.slice(j+1,j+5);if(!/^[a-f0-9]{4}$/i.test(hex))break;text+=String.fromCharCode(parseInt(hex,16));j+=4}else{const map={'n':'\n','r':'\r','t':'\t','b':'\b','f':'\f','"':'"','\\':'\\','/':'/'};if(!(next in map))return null;text+=map[next]}}
      else text+=c;
    }
    if(/[\uD800-\uDBFF]$/.test(text))text=text.slice(0,-1);
    return {text,done:end};
  }
  return null;
}
export async function readChatStream(response,onContent){
  if(!/text\/event-stream/i.test(response.headers.get('content-type')||'')){
    const json=await response.json();const text=json?.choices?.[0]?.message?.content||'';onContent(text);return text;
  }
  const reader=response.body.getReader(),decoder=new TextDecoder();let buffer='',raw='',done=false;
  const event=block=>{if(done)return;const data=block.split('\n').filter(l=>l.startsWith('data:')).map(l=>l.slice(5).trimStart()).join('\n');if(!data)return;if(data.trim()==='[DONE]'){done=true;return}const json=JSON.parse(data);if(json.error)throw new Error('AI 流式响应失败');const delta=json?.choices?.[0]?.delta?.content;if(typeof delta==='string'&&delta){raw+=delta;if(raw.length>64000)throw new Error('AI 响应过长');onContent(raw)}};
  try{while(!done){const chunk=await reader.read();buffer+=decoder.decode(chunk.value||new Uint8Array(),{stream:!chunk.done});buffer=buffer.replace(/\r\n/g,'\n');let at;while((at=buffer.indexOf('\n\n'))>=0){event(buffer.slice(0,at));buffer=buffer.slice(at+2)}if(buffer.length>128000)throw new Error('AI 流式帧过长');if(chunk.done){if(buffer.trim())event(buffer);break}}}finally{await reader.cancel().catch(()=>{});reader.releaseLock()}
  return raw;
}

/** Native Chat Completions deltas: preserve tool IDs/indices and fragmented arguments. */
export async function readToolStream(response,onContent=()=>{},onDelta=()=>{}){
  if(!/text\/event-stream/i.test(response.headers.get('content-type')||'')){
    const json=await response.json();if(json.error)throw new Error('AI 工具响应失败');return json.choices?.[0]?.message||{};
  }
  const reader=response.body.getReader(),decoder=new TextDecoder(),calls=new Map();
  let buffer='',content='',reasoning='',finished=false;
  const event=block=>{
    const text=block.split('\n').filter(s=>s.startsWith('data:')).map(s=>s.slice(5).trimStart()).join('\n');
    if(!text)return;if(text.trim()==='[DONE]'){finished=true;return;}
    const json=JSON.parse(text);if(json.error)throw new Error('AI 工具响应失败');const d=json.choices?.[0]?.delta||{};if(d.content||d.tool_calls?.length||d.reasoning_content)onDelta();
    if(d.reasoning_content)reasoning+=d.reasoning_content;
    for(const t of d.tool_calls||[]){const index=t.index??calls.size;if(!Number.isInteger(index)||index<0||index>7)throw Object.assign(new Error('工具调用数量超限'),{code:'tool_call_limit'});const prev=calls.get(index)||{id:'',type:'function',function:{name:'',arguments:''}};if(t.id)prev.id+=t.id;if(t.function?.name)prev.function.name+=t.function.name;if(t.function?.arguments)prev.function.arguments+=t.function.arguments;if(prev.id.length>200||prev.function.name.length>64||prev.function.arguments.length>16000)throw new Error('工具参数超长');calls.set(index,prev);}
    if(typeof d.content==='string'){content+=d.content;if(content.length>32000)throw new Error('AI 回复过长');onContent(content,calls.size>0);}
    if(reasoning.length>64000)throw new Error('AI 推理过长');
  };
  try{while(!finished){const chunk=await reader.read();buffer+=decoder.decode(chunk.value||new Uint8Array(),{stream:!chunk.done});buffer=buffer.replace(/\r\n/g,'\n');let at;while((at=buffer.indexOf('\n\n'))>=0){event(buffer.slice(0,at));buffer=buffer.slice(at+2);}if(buffer.length>128000)throw new Error('AI 帧过长');if(chunk.done){if(buffer.trim())event(buffer);break;}}}finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
  return {role:'assistant',content:content||null,...(reasoning?{reasoning_content:reasoning}:{}),...(calls.size?{tool_calls:[...calls.entries()].sort((a,b)=>a[0]-b[0]).map(([,v])=>v)}:{})};
}
