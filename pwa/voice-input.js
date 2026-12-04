export function encodeWav(audioBuffer){
  const rate=16000;const length=Math.round(audioBuffer.duration*rate);const bytes=new ArrayBuffer(44+length*2);const view=new DataView(bytes);
  const text=(offset,string)=>{for(let i=0;i<string.length;i++)view.setUint8(offset+i,string.charCodeAt(i))};
  text(0,'RIFF');view.setUint32(4,36+length*2,true);text(8,'WAVE');text(12,'fmt ');view.setUint32(16,16,true);view.setUint16(20,1,true);view.setUint16(22,1,true);view.setUint32(24,rate,true);view.setUint32(28,rate*2,true);view.setUint16(32,2,true);view.setUint16(34,16,true);text(36,'data');view.setUint32(40,length*2,true);
  const channel=audioBuffer.getChannelData(0);
  for(let i=0;i<length;i++){const index=i*audioBuffer.sampleRate/rate;const a=Math.floor(index),b=Math.min(channel.length-1,a+1);const sample=channel[a]*(1-(index-a))+channel[b]*(index-a);view.setInt16(44+i*2,Math.max(-1,Math.min(1,sample||0))*32767,true)}
  return bytes;
}
export function setupVoiceInput({button,onText,status}){
  let recorder,stream,chunks=[],timer,busy=false;
  const release=()=>{clearTimeout(timer);stream?.getTracks().forEach(track=>track.stop());stream=null;button.classList.remove('recording');button.setAttribute('aria-pressed','false')};
  button.setAttribute('aria-pressed','false');button.title='点击录音，再次点击结束；使用 Fish Audio 识别';
  button.addEventListener('click',async()=>{
    if(busy)return;
    if(recorder?.state==='recording'){recorder.stop();return}
    busy=true;
    try{
      if(!navigator.mediaDevices?.getUserMedia||!window.MediaRecorder)throw new Error('当前环境不支持录音，请检查麦克风权限');
      const response=await fetch('/api/config');const data=await response.json();if(!data.config?.fish.configured&&!data.config?.speech?.localRecognition)throw new Error('请先在设置中填写 Fish Audio 密钥，再使用语音输入');
      stream=await navigator.mediaDevices.getUserMedia({audio:{channelCount:1,echoCancellation:true,noiseSuppression:true}});
      chunks=[];recorder=new MediaRecorder(stream);recorder.ondataavailable=event=>{if(event.data.size)chunks.push(event.data)};
      recorder.onstop=async()=>{
        busy=true;button.disabled=true;release();status('正在识别语音…');let context;
        try{
          const bytes=await new Blob(chunks,{type:recorder.mimeType}).arrayBuffer();context=new AudioContext();const audio=await context.decodeAudioData(bytes);
          const result=await fetch('/api/speech/recognize',{method:'POST',headers:{'Content-Type':'audio/wav'},body:encodeWav(audio),signal:AbortSignal.timeout(40000)});
          const payload=await result.json();if(!result.ok)throw new Error(payload.error||'语音识别失败');await onText(payload.text);
        }catch(error){status(error.name==='NotAllowedError'?'麦克风权限未开启':error.message,true)}
        finally{await context?.close();busy=false;button.disabled=false;chunks=[]}
      };
      recorder.onerror=()=>{release();status('录音失败，请检查麦克风设备',true)};
      recorder.start();busy=false;button.classList.add('recording');button.setAttribute('aria-pressed','true');status('正在录音，点击结束（最长 60 秒；本地识别优先）');timer=setTimeout(()=>{if(recorder.state==='recording')recorder.stop()},60000);
    }catch(error){busy=false;release();status(error.name==='NotAllowedError'?'麦克风权限未开启，请在系统设置中允许录音':error.message,true)}
  });
  window.addEventListener('pagehide',()=>{if(recorder?.state==='recording'){recorder.onstop=null;recorder.stop()}release()});
}
