import test from 'node:test';
import assert from 'node:assert/strict';
import {localTimeContext,normalizeTimezone} from '../server/time-context.js';
import {clientTimeContext} from '../pwa/client-time.js';
import {isAutoplayBlocked} from '../pwa/music-playback.js';
test('时区校验拒绝任意偏移/无效输入，兜底为系统 IANA 时区',()=>{
  for(const input of [null,{},'Invalid/Zone','+08:00',''])assert.equal(normalizeTimezone(input),null);
  assert.equal(normalizeTimezone('Asia/Shanghai'),'Asia/Shanghai');
  assert.equal(localTimeContext('bad').timezone,normalizeTimezone(Intl.DateTimeFormat().resolvedOptions().timeZone)||'UTC');
});
for(const [time,period] of [['01:59','深夜'],['02:00','凌晨'],['04:59','凌晨'],['05:00','清晨'],['08:59','清晨'],['09:00','上午'],['11:59','上午'],['12:00','午休'],['13:59','午休'],['14:00','下午'],['17:59','下午'],['18:00','傍晚'],['20:59','傍晚'],['21:00','深夜'],['23:59','深夜']]) {
  test('本地时间段边界 '+time+' → '+period,()=>assert.equal(localTimeContext('UTC','2026-11-28T'+time+':00Z').dayPeriod,period));
}
test('客户端跨日期、周末与非整小时偏移采用真实时区而非服务端日期',()=>{
  const la=localTimeContext('America/Los_Angeles','2026-11-28T02:15:00Z');assert.equal(la.localTimeStr,'2026-11-27 18:15');assert.equal(la.weekday,'周五');assert.equal(la.isWeekend,false);assert.equal(la.utcOffsetMinutes,480);
  const sh=localTimeContext('Asia/Shanghai','2026-11-28T02:15:00Z');assert.equal(sh.localTimeStr,'2026-11-28 10:15');assert.equal(sh.isWeekend,true);assert.equal(sh.utcOffsetMinutes,-480);
  assert.equal(localTimeContext('Asia/Kathmandu','2026-11-28T02:15:00Z').utcOffsetMinutes,-345);
});
test('DST 春季跳时与秋季重复小时不使用客户端旧偏移',()=>{
  assert.equal(localTimeContext('America/New_York','2026-03-08T06:59:00Z').localTimeStr,'2026-03-08 01:59');
  assert.equal(localTimeContext('America/New_York','2026-03-08T07:00:00Z').localTimeStr,'2026-03-08 03:00');
  assert.equal(localTimeContext('America/New_York','2026-11-01T05:30:00Z').utcOffsetMinutes,240);
  assert.equal(localTimeContext('America/New_York','2026-11-01T06:30:00Z').utcOffsetMinutes,300);
});
test('前端时区载荷使用 getTimezoneOffset 符号，autoplay 阻止与坏音源区分',()=>{
  const data=clientTimeContext();assert.ok(normalizeTimezone(data.timezone));assert.equal(data.utcOffsetMinutes,new Date().getTimezoneOffset());
  assert.equal(isAutoplayBlocked({name:'NotAllowedError'}),true);assert.equal(isAutoplayBlocked({name:'NotSupportedError'}),false);
});
