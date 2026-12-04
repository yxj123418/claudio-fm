export function parseLrc(text = '') {
  const offset = Number(String(text).match(/\[offset:\s*(-?\d+)\]/i)?.[1] || 0) / 1000;
  const rows = [];
  for (const line of String(text).split(/\r?\n/)) {
    const times = [...line.matchAll(/\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]/g)];
    const words = line.replace(/\[[^\]]*\]/g, '').replace(/<\d{1,3}:\d{2}(?:\.\d+)?>/g, '').trim();
    for (const match of times) {
      const time = Number(match[1])*60 + Number(match[2]) + Number('0.' + (match[3] || '0')) + offset;
      if (Number(match[2]) < 60 && Number.isFinite(time)) rows.push({ time: Math.max(0,time), text: words });
    }
  }
  return rows.sort((a,b) => a.time-b.time).filter((r,i,all) => !i || r.time!==all[i-1].time || r.text!==all[i-1].text);
}
export function lyricIndexAt(rows, time) {
  let low=0, high=rows.length-1, found=-1;
  while(low<=high){const mid=(low+high)>>1;if(rows[mid].time<=time){found=mid;low=mid+1}else high=mid-1}
  return found;
}
export function normalizeMetadata(value='') {
  return String(value).normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim();
}
export function matchesRecording(record, track) {
  if(normalizeMetadata(record.trackName)!==normalizeMetadata(track.title)) return false;
  if(normalizeMetadata(record.artistName)!==normalizeMetadata(track.artist)) return false;
  const actual=Number(track.durationSec), candidate=Number(record.duration);
  // Without a known duration, do not auto-attach lyrics to a potentially different recording.
  return actual>0 && candidate>0 && Math.abs(actual-candidate)<=2;
}

// A provider's explicit instrumental marker is not the same as a failed lookup.
export function normalizeLyricPayload(data = {}) {
  const text = String(data.syncedLyrics || data.lrc?.lyric || data.plainLyrics || '').trim();
  const rows = parseLrc(text);
  const words = rows.length ? rows.map(row => row.text).filter(Boolean) : text.split(/\r?\n/).filter(Boolean);
  const instrumental = data.instrumental === true || data.nolyric === true || words.some(line => /^(?:纯音乐[，,。\s]*请欣赏|纯音乐|instrumental)$/i.test(line.trim()));
  if (instrumental) return {syncedLyrics:null, plainLyrics:null, instrumental:true};
  return {syncedLyrics:rows.length ? text : null, plainLyrics:rows.length ? null : text || null, instrumental:false};
}
