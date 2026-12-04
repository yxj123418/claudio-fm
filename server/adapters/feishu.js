import { config } from '../config.js';

/**
 * 第一层：VOICE · I/O — 飞书日程适配器 (lark)
 * 读取飞书日历接下来的日程，注入 Context Window ③ 环境注入与 scheduler 日历 hook。
 */
async function getTenantAccessToken() {
  const res = await fetch('https://open.feishu.cn/open-apis/auth/v3/tenant_access_token/internal', {
    method: 'POST',signal:AbortSignal.timeout(4000),
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      app_id: config.feishu.appId,
      app_secret: config.feishu.appSecret,
    }),
  });
  if (!res.ok) throw new Error(`飞书认证 HTTP ${res.status}`);
  const data = await res.json();
  if (!data?.tenant_access_token) throw new Error('获取飞书 tenant_access_token 失败');
  return data.tenant_access_token;
}

export async function getCalendarContext() {
  if (!config.feishu.appId || !config.feishu.appSecret) {
    return { status: 'unconfigured', summary: '日程服务未配置', events: [] };
  }

  try {
    const token = await getTenantAccessToken();
    const nowSec = Math.floor(Date.now() / 1000);
    const endSec = nowSec + 12 * 3600;
    const url = `https://open.feishu.cn/open-apis/calendar/v4/calendars/${encodeURIComponent(
      config.feishu.calendarId
    )}/events?start_time=${nowSec}&end_time=${endSec}`;

    const res = await fetch(url, {
      signal:AbortSignal.timeout(4000),headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) throw new Error(`飞书 HTTP ${res.status}`);
    const data = await res.json();
    if (data.code && data.code !== 0) throw new Error(data.msg || '飞书日程接口返回错误');
    const items = data?.data?.items || [];
    const events = items.map((ev) => {
      const startTs = Number(ev.start_time?.timestamp || 0);
      return {
        title: ev.summary || '未命名日程',
        startTime: startTs ? new Date(startTs * 1000).toISOString() : null,
        minutesUntil: startTs ? Math.round((startTs - nowSec) / 60) : 999,
      };
    });
    return { status: 'available', summary: `已读取 ${events.length} 条日程`, events };
  } catch (err) {
    console.warn('[feishu] 读取日程失败:', err.message);
    return { status: 'unavailable', summary: '日程获取暂不可用', events: [] };
  }
}

export async function getUpcomingEvents() {
  return (await getCalendarContext()).events;
}
