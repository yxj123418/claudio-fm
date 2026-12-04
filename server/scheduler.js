import {localTimeContext} from './time-context.js';
import { state } from './state.js';
import { handleChatIntent } from './router.js';
import { getUpcomingEvents, getCalendarContext } from './adapters/feishu.js';
import { getWeatherContext } from './adapters/weather.js';

/**
 * 第二层：SCHEDULER.JS — 节律调度
 * 07:00 规划 · 09:00 早间 · 小时情绪检查 · 日历 hook
 */
export function getTodayDateStr() {
  return localTimeContext(state.getOnboarding().timezone).localDate;
}

export async function generateDailyPlan() {
  const dateStr = getTodayDateStr();
  const [weather, calendar] = await Promise.all([getWeatherContext(), getCalendarContext()]);

  const slots = [
    { time: '07:00', phase: 'daily-plan', mood: 'prep', note: `天气：${weather.summary}；日程：${calendar.summary}` },
    { time: '09:00', phase: 'morning', mood: 'fresh', note: '早间唤醒：轻爵士 / 原声民谣 + 天气与日程简报' },
    { time: '14:00', phase: 'deep-work', mood: 'focus', note: '午后专注：低人声干扰器乐 / 氛围音乐' },
    { time: '21:00', phase: 'late-night', mood: 'calm', note: '深夜电台：经典慢歌与尼龙弦吉他，开启 DJ 陪伴播报' },
  ];

  state.addTrace('scheduler', `07:00 生成今日节律规划 (${dateStr})`);
  return state.savePlan(dateStr, slots);
}

export function startScheduler() {
  const firedKeys = new Set();

  const tick = async () => {
    const now = new Date();
    const dateStr = getTodayDateStr();
    const local=localTimeContext(state.getOnboarding().timezone,now);
    const [hh,mm]=[String(local.hour).padStart(2,'0'),String(local.minute).padStart(2,'0')];
    const key = `${dateStr}-${hh}:${mm}`;

    if (firedKeys.has(key)) return;

    // 07:00 规划
    if (hh === '07' && mm === '00') {
      firedKeys.add(key);
      await generateDailyPlan();
    }

    // 09:00 早间播报
    if (hh === '09' && mm === '00') {
      firedKeys.add(key);
      state.addTrace('scheduler', '09:00 触发早间电台播报');
      if (!state.getPrefs().quietRadio) await handleChatIntent('', { triggerSource: 'scheduler:09:00-morning' });
    }

    // 每小时整点情绪检查
    if (mm === '00' && hh !== '07' && hh !== '09') {
      firedKeys.add(key);
      state.addTrace('scheduler', `${hh}:00 小时情绪与日历 hook 检查`);
      const events = await getUpcomingEvents();
      const soonEvent = events.find((e) => e.minutesUntil >= 0 && e.minutesUntil <= 15);
      if (soonEvent) {
        state.addTrace('calendar-hook', `即将开始日程: ${soonEvent.title}`);
      }
    }
  };

  // 启动时确保当日已有 plan
  if (!state.getPlan(getTodayDateStr())) {
    generateDailyPlan().catch((err) => console.error('[scheduler] 初始化当日规划失败:', err.message));
  }

  const timer = setInterval(tick, 30_000);
  timer.unref();
  return timer;
}
