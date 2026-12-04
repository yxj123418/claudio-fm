export function audioExtension(bytes){
  const b=Buffer.from(bytes);
  if(b.length<8)return null;
  if(b.subarray(0,3).toString()==='ID3'||(b[0]===255&&(b[1]&224)===224))return 'mp3';
  if(b.subarray(0,4).toString()==='fLaC')return 'flac';
  if(b.subarray(0,4).toString()==='OggS')return 'ogg';
  if(b.length>=12&&b.subarray(0,4).toString()==='RIFF'&&b.subarray(8,12).toString()==='WAVE')return 'wav';
  if(b.subarray(4,8).toString()==='ftyp')return 'm4a';
  return null;
}
export function safeServiceError(error,key=''){
  let message=String(error?.message||error||'服务不可用');
  if(key)message=message.split(key).join('[已隐藏]');
  return message.replace(/Bearer\s+\S+/gi,'Bearer [已隐藏]').slice(0,220);
}
