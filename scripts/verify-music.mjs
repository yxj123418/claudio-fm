import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Use isolated state and no paid API calls. Keep diagnostics in the OS temp directory.
const diagnostics = fs.mkdtempSync(path.join(os.tmpdir(), 'claudio-music-live-'));
process.env.CLAUDIO_DATA_DIR=diagnostics;process.env.CLAUDIO_ENV_PATH=path.join(diagnostics,'.env');
process.env.STATE_DB_PATH = path.join(diagnostics, 'state.json');
process.env.MUSIC_PROVIDER='netease';
process.env.DEEPSEEK_API_KEY = '';
process.env.DEEPSEEK_OFFICIAL_API_KEY = '';
process.env.DEEPSEEK_CUSTOM_API_KEY = '';
process.env.DEEPSEEK_CHANNEL = 'official';
process.env.FISH_API_KEY = '';
const { createServer } = await import('../server/index.js');
const { config } = await import('../server/config.js');
const server = createServer();
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${server.address().port}`;
try {
  assert.equal(config.music.provider, 'netease');
  for (const query of ['lofi', 'acoustic', 'jazz']) {
    const response = await fetch(`${base}/api/chat`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ message: `/play ${query}` }),
      signal: AbortSignal.timeout(90000),
    });
    assert.equal(response.status, 200);
    const data = await response.json();
    assert.notEqual(data.message.reason, 'music_not_found', `No playable result for ${query}`);
    const track = data.nowPlaying;
    assert.equal(track.source, 'ncm');
    const audio = await fetch(`${base}${track.url}`, { headers: { Range: 'bytes=0-65535' }, signal: AbortSignal.timeout(30000) });
    assert.equal(audio.status, 206);
    assert.match(audio.headers.get('content-type'), /^audio\//);
    const bytes = Buffer.from(await audio.arrayBuffer());
    assert.ok(bytes.length > 4096);
    assert.ok(bytes.subarray(0, 3).toString() === 'ID3' || (bytes[0] === 255 && (bytes[1] & 224) === 224), 'Expected MP3 bytes');
    console.log(JSON.stringify({ query, title: track.title, artist: track.artist, durationSec: track.durationSec,
      status: audio.status, contentType: audio.headers.get('content-type'), bytes: bytes.length }));
  }
  console.log(`PASS: live search, direct-play route and audio Range streaming. Diagnostics: ${diagnostics}`);
} finally {
  server.closeAllConnections();
  await new Promise(resolve => server.close(resolve));
}
