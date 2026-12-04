const zones=new Map(),formatters=new Map();
/** IANA time zones, never a guessed fixed UTC offset (DST matters). */
export function normalizeTimezone(value) {
  if (typeof value !== 'string' || !value.trim() || value.length > 100 || /^[+-]/.test(value)) return null;
  const key=value.trim();if(zones.has(key))return zones.get(key);
  let zone=null;try{zone=new Intl.DateTimeFormat('en-US',{timeZone:key}).resolvedOptions().timeZone}catch{}
  if(zones.size>=64)zones.delete(zones.keys().next().value);zones.set(key,zone);return zone;
}
export function localTimeContext(timezone, now = new Date()) {
  const zone = normalizeTimezone(timezone) || normalizeTimezone(Intl.DateTimeFormat().resolvedOptions().timeZone) || 'UTC';
  const date = now instanceof Date ? now : new Date(now);
  if (!Number.isFinite(date.getTime())) throw new Error('无效时间');
  if(!formatters.has(zone)){if(formatters.size>=64)formatters.delete(formatters.keys().next().value);formatters.set(zone,new Intl.DateTimeFormat('en-CA',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'}))}
  const parts=Object.fromEntries(formatters.get(zone).formatToParts(date).map(part=>[part.type,part.value]));
  const hour=Number(parts.hour), minute=Number(parts.minute);
  const localDate=parts.year+'-'+parts.month+'-'+parts.day;
  const wallClock=Date.UTC(Number(parts.year),Number(parts.month)-1,Number(parts.day),hour,minute,Number(parts.second));
  const day=new Date(Date.UTC(Number(parts.year),Number(parts.month)-1,Number(parts.day))).getUTCDay();
  return {timezone:zone, timeZone:zone, now:date.toISOString(), localDate, localTimeStr:localDate+' '+parts.hour+':'+parts.minute,
    hour, minute, weekday:['周日','周一','周二','周三','周四','周五','周六'][day], isWeekend:day===0||day===6,
    utcOffsetMinutes:Math.round((Math.floor(date.getTime()/1000)*1000-wallClock)/60000),
    dayPeriod:hour>=5&&hour<9?'清晨':hour>=9&&hour<12?'上午':hour>=12&&hour<14?'午休':hour>=14&&hour<18?'下午':hour>=18&&hour<21?'傍晚':hour>=21||hour<2?'深夜':'凌晨'};
}
