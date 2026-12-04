import { config } from '../config.js';

/**
 * 第一层：VOICE · I/O — OpenWeather 天气适配器
 */
export async function getWeatherContext() {
  if (!config.weather.apiKey) {
    return { status: 'unconfigured', city: config.weather.city, tempC: null, condition: null, summary: '天气服务未配置' };
  }

  try {
    const url = `https://api.openweathermap.org/data/2.5/weather?q=${encodeURIComponent(
      config.weather.city
    )}&units=${encodeURIComponent(config.weather.units)}&lang=zh_cn&appid=${encodeURIComponent(
      config.weather.apiKey
    )}`;
    const res = await fetch(url, {signal:AbortSignal.timeout(4000)});
    if (!res.ok) throw new Error(`OpenWeather HTTP ${res.status}`);
    const data = await res.json();
    const desc = data?.weather?.[0]?.description || '未知';
    if (!Number.isFinite(data?.main?.temp)) throw new Error('天气响应缺少有效温度');
    const temp = Math.round(data.main.temp);
    return {
      status: 'available',
      city: data.name || config.weather.city,
      tempC: temp,
      condition: data?.weather?.[0]?.main || 'Unknown',
      summary: `${data.name || config.weather.city} ${temp}°C ${desc}`,
    };
  } catch (err) {
    console.warn('[weather] 获取天气失败:', err.message);
    return { status: 'unavailable', city: config.weather.city, tempC: null, condition: null, summary: '天气获取暂不可用' };
  }
}
