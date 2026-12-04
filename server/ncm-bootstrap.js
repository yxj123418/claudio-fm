import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {randomInt} from 'node:crypto';
import {createRequire} from 'node:module';
const require = createRequire(import.meta.url);
const validKey = value => Boolean(value && (value.sk === undefined || typeof value.sk === 'string') && typeof value.publicKey === 'string' && Buffer.from(value.publicKey, 'base64').length === 32 && value.version !== undefined);

// The embedded SDK does not run generateConfig(). Its song_url_v1 module uses
// XEAPI and reads this public-key file lazily. Bootstrap only that prerequisite,
// not the upstream server, anonymous-account registration or unblock plugins.
export function createPlaybackBootstrap({
  keyPath = path.join(os.tmpdir(), 'xeapi_public_key'),
  load = require,
  fetchImpl = (...args) => fetch(...args),
} = {}) {
  let ready = false;
  let pending;
  const cachedKey = () => {
    try { const value = JSON.parse(fs.readFileSync(keyPath, 'utf8')); return validKey(value) ? value : null; }
    catch { return null; }
  };
  async function initialize() {
    const cached = cachedKey();
    try {
      const crypto = load('@neteasecloudmusicapienhanced/api/util/crypto.js');
      const {APP_CONF} = load('@neteasecloudmusicapienhanced/api/util/config.json');
      const nonce = Array.from({length:16}, () => String(randomInt(10))).join('');
      const timestamp = String(Date.now());
      const data = new URLSearchParams({
        appVersion:'9.5.61',currentKeyVersion:String(cached?.version || ''),deviceId:'',nonce,
        os:'android',requestType:'active',signature:crypto.xeapiSign(timestamp,nonce),
        t1:'',t2:'',timestamp,uid:'',
      });
      const response = await fetchImpl(APP_CONF.apiDomain + '/api/bsr/sk/get', {
        method:'POST',
        headers:{'Content-Type':'application/x-www-form-urlencoded;charset=utf-8','User-Agent':'NeteaseMusic/9.5.61.260802021928(9005061);Dalvik/2.1.0 (Linux; U; Android 12; HBN-AL00 Build/cd737a2.0)'},
        body:data.toString(),signal:AbortSignal.timeout(8500),
      });
      if (!response.ok) throw new Error('key exchange HTTP ' + response.status);
      const payload = await response.json();
      if (payload?.code !== 200 || !payload.data?.encryptedData || !payload.data.signature || crypto.xeapiSign(payload.data.timestamp,nonce) !== payload.data.signature) throw new Error('invalid key exchange response');
      const key = crypto.xeapiDecryptPublicKey(payload.data.encryptedData);
      if (!validKey(key)) throw new Error('invalid public key');
      fs.writeFileSync(keyPath, JSON.stringify(key), {encoding:'utf8',mode:0o600});
      ready = true;
    } catch (cause) {
      // A validated cache is a network-offline fallback, not a synthetic key.
      if (cached) { ready = true; return; }
      throw new Error('网易云播放服务初始化失败，请检查网络后点击播放重试；无需重新扫码', {cause});
    }
  }
  return async () => {
    if (ready) return;
    if (!pending) pending = initialize().finally(() => { pending = null; });
    return pending;
  };
}
