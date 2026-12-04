// Explicit MP3 append avoids Chromium buffering a short, unknown-length response to EOF.
// Unsupported formats/browsers retain native playback of the same capability (no second synthesis).
export class StreamingAudioSource {
  constructor(audio,{onError=()=>{}}={}){this.audio=audio;this.onError=onError;this.generation=0}
  stop(){this.generation++;this.controller?.abort();if(this.objectUrl)URL.revokeObjectURL(this.objectUrl);this.objectUrl=null}
  async open(url,{native=false}={}){
    this.stop();const generation=this.generation;
    if(native||!url.startsWith('/api/tts/stream?')||!globalThis.MediaSource?.isTypeSupported('audio/mpeg')){this.audio.src=url;return}
    const controller=new AbortController();this.controller=controller;
    const response=await fetch(url,{signal:controller.signal});if(!response.ok){await response.body?.cancel();throw new Error('语音流请求失败（'+response.status+'）')}
    if(!/^audio\/mpeg(?:;|$)/i.test(response.headers.get('content-type')||'')){await response.body?.cancel();if(generation===this.generation)this.audio.src=url;return}
    if(generation!==this.generation){await response.body?.cancel();return}
    const media=new MediaSource();const objectUrl=URL.createObjectURL(media);this.objectUrl=objectUrl;
    const opened=new Promise((resolve,reject)=>{const done=()=>{media.removeEventListener('sourceopen',ready);controller.signal.removeEventListener('abort',cancel)};const ready=()=>{done();resolve()};const cancel=()=>{done();reject(new DOMException('Cancelled','AbortError'))};media.addEventListener('sourceopen',ready,{once:true});controller.signal.addEventListener('abort',cancel,{once:true})});
    this.audio.src=objectUrl;await opened;if(generation!==this.generation)return;
    const buffer=media.addSourceBuffer('audio/mpeg');buffer.mode='sequence';
    const append=bytes=>new Promise((resolve,reject)=>{
      const done=()=>{buffer.removeEventListener('updateend',ready);buffer.removeEventListener('error',failed);controller.signal.removeEventListener('abort',cancel)};
      const ready=()=>{done();resolve()};const failed=()=>{done();reject(new Error('语音分块解码失败'))};const cancel=()=>{done();reject(new DOMException('Cancelled','AbortError'))};
      buffer.addEventListener('updateend',ready,{once:true});buffer.addEventListener('error',failed,{once:true});controller.signal.addEventListener('abort',cancel,{once:true});
      try{buffer.appendBuffer(bytes)}catch(error){done();reject(error)}
    });
    this.task=(async()=>{const reader=response.body.getReader();try{
      let total=0;while(generation===this.generation){const row=await reader.read();if(row.done)break;total+=row.value.byteLength;if(total>20*1024*1024)throw new Error('语音流过大');await append(row.value)}
      if(generation===this.generation&&media.readyState==='open')media.endOfStream();
    }catch(error){if(generation===this.generation&&!controller.signal.aborted){this.onError(error)}}finally{await reader.cancel().catch(()=>{});reader.releaseLock()}})();
  }
}
