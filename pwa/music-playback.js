export function retryMusicPlayback(audio) {
  // A failed HTMLMediaElement keeps its error state until load() is called.
  if (audio.error) audio.load();
  return audio.play();
}

export async function describeMusicFailure(url, fetchImpl = fetch) {
  const fallback = '音频加载失败，请点击播放重试';
  if (!/^\/api\/music\/stream\/ncm\/\d+$/.test(String(url || ''))) return fallback;
  try {
    const response = await fetchImpl(url, {headers:{Range:'bytes=0-15'},signal:AbortSignal.timeout(12000)});
    if (!response.ok) {
      const data = await response.json();
      if (typeof data.error === 'string' && data.error.trim()) return data.error.trim().slice(0,200);
      return '网易云暂时无法提供音频，请点击播放重试';
    }
    await response.body?.cancel();
    return '音频连接已恢复，请点击播放重试';
  } catch {
    return '音乐连接暂时不可用，请检查网络后点击播放重试';
  }
}

export function isAutoplayBlocked(error) {return error?.name==='NotAllowedError';}
