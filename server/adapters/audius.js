import {musicTimeout} from '../music-budget.js';
import {matchesRequestedTrack} from '../track-match.js';
import { Readable } from 'node:stream';

// Official read-only API endpoints. Never persist expiring storage redirect URLs.
const API_BASES = ['https://api.audius.co/v1', 'https://discoveryprovider.audius.co/v1'];
const APP_NAME = 'Claudio';
const TRACK_ID = /^[a-zA-Z0-9]{1,64}$/;

function apiUrl(base, endpoint, params = {}) {
  const url = new URL(`${base}${endpoint}`);
  url.searchParams.set('app_name', APP_NAME);
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, String(value));
  return url;
}

async function readApi(endpoint, params) {
  for (const base of API_BASES) {
    try {
      const response = await fetch(apiUrl(base, endpoint, params), { signal: AbortSignal.timeout(musicTimeout(6000)) });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const result = await response.json();
      if (!Array.isArray(result.data)) throw new Error('Invalid Audius response');
      return result.data;
    } catch {
      // A failed discovery node must not take down the other official endpoint.
    }
  }
  return [];
}

function publicTrack(track) {
  if (!TRACK_ID.test(track.id || '') || !track.title || track.is_streamable !== true ||
      track.is_stream_gated || track.is_delete || track.access?.stream === false) return null;
  return {
    id: `audius:${track.id}`,
    title: track.title,
    artist: track.user?.name || 'Unknown',
    artistRole: 'uploader',
    album: 'Audius',
    durationSec: Number(track.duration) || 0,
    coverUrl: track.artwork?.['480x480'] || track.artwork?.['150x150'] || null,
    url: `/api/music/stream/audius/${track.id}`,
    source: 'audius',
    sourceUrl: track.user?.handle && track.slug
      ? `https://audius.co/${encodeURIComponent(track.user.handle)}/${encodeURIComponent(track.slug)}`
      : null,
  };
}

// Clear the connection timer after headers: a full song must not abort after 8 seconds.
async function openStream(id, range, signal) {
  if (!TRACK_ID.test(id)) throw new Error('Invalid Audius track ID');
  for (const base of API_BASES) {
    const controller = new AbortController();
    const abort = () => controller.abort();
    if (signal?.aborted) throw new Error('Audio request cancelled');
    signal?.addEventListener('abort', abort, { once: true });
    const timer = setTimeout(abort, 8000);
    try {
      const response = await fetch(apiUrl(base, `/tracks/${id}/stream`), {
        headers: range ? { Range: range } : {}, signal: controller.signal,
      });
      clearTimeout(timer);
      if (response.status === 416) {
        return { response, dispose: () => signal?.removeEventListener('abort', abort) };
      }
      if (!response.ok || !/^audio\//i.test(response.headers.get('content-type') || '')) {
        await response.body?.cancel();
        throw new Error('No playable audio');
      }
      return { response, dispose: () => signal?.removeEventListener('abort', abort) };
    } catch {
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
    }
  }
  throw new Error('Audius 音频暂时不可用，请换一首或稍后重试。');
}

async function hasAudio(id, timeoutMs) {
  let stream;
  let reader;
  try {
    // Probe actual bytes, not a HEAD response or an unverified metadata URL.
    stream = await openStream(id, 'bytes=0-4095', AbortSignal.timeout(musicTimeout(timeoutMs)));
    if (!stream.response.ok || !stream.response.body) {
      await stream.response.body?.cancel();
      return false;
    }
    reader = stream.response.body.getReader();
    const prefix = new Uint8Array(3);
    let length = 0;
    while (length < prefix.length) {
      const { value, done } = await reader.read();
      if (done) return false;
      const part = value.subarray(0, prefix.length - length);
      prefix.set(part, length);
      length += part.length;
    }
    return (prefix[0] === 73 && prefix[1] === 68 && prefix[2] === 51) ||
      (prefix[0] === 255 && (prefix[1] & 224) === 224);
  } catch {
    return false;
  } finally {
    await reader?.cancel().catch(() => {});
    stream?.dispose();
  }
}

export async function searchAudiusTracks(keywords, limit = 5, match = null) {
  const query = String(keywords || '').trim();
  if (!query) return [];
  const count = Math.max(1, Math.min(10, Number(limit) || 5));
  const deadline = Date.now() + 20000;
  const tracks = await readApi('/tracks/search', { query, limit: Math.min(30, count * 4) });
  const results = [];
  const seen = new Set();
  for (const raw of tracks) {
    const track = publicTrack(raw);
    if (!track || seen.has(track.id) || (match && !matchesRequestedTrack(track,match))) continue;
    seen.add(track.id);
    const remaining = deadline - Date.now();
    if (remaining <= 0) break;
    if (await hasAudio(String(raw.id), Math.min(10000, remaining))) results.push(track);
    if (results.length >= count) break;
  }
  return results;
}

export async function streamAudiusTrack(req, res, id) {
  if (!TRACK_ID.test(id)) {
    res.writeHead(400, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: false, error: 'Invalid Audius track ID' }));
    return;
  }
  const range = req.headers.range;
  if (range && !/^bytes=\d*-\d*$/.test(range)) {
    res.writeHead(416);
    res.end();
    return;
  }
  const controller = new AbortController();
  const abort = () => controller.abort();
  res.once('close', abort);
  let stream;
  try {
    stream = await openStream(id, range, controller.signal);
    const { response } = stream;
    const headers = { 'Cache-Control': 'no-store' };
    for (const name of ['content-type', 'content-length', 'content-range', 'accept-ranges']) {
      const value = response.headers.get(name);
      if (value) headers[name] = value;
    }
    res.writeHead(response.status, headers);
    if (!response.body) { res.end(); return; }
    // Backpressure and cancellation keep full-song streaming memory bounded.
    const body = Readable.fromWeb(response.body);
    body.on('error', () => res.destroy());
    res.once('close', () => body.destroy());
    await new Promise(resolve => {
      res.once('finish', resolve);
      res.once('close', resolve);
      body.pipe(res);
    });
  } catch (error) {
    if (!res.headersSent && !res.destroyed) {
      res.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, error: error.message }));
    } else if (!res.destroyed) res.destroy();
  } finally {
    stream?.dispose();
    res.removeListener('close', abort);
  }
}
