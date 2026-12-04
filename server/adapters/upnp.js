import { config } from '../config.js';

/**
 * 第一层：VOICE · I/O — UPnP 客厅功放推流适配器（如 Naim）
 * 通过标准 UPnP AVTransport SOAP 动作 SetAVTransportURI + Play 推送音频直链。
 */
function buildSoapEnvelope(action, bodyXml) {
  return `<?xml version="1.0" encoding="utf-8"?>
<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/">
  <s:Body>
    <u:${action} xmlns:u="urn:schemas-upnp-org:service:AVTransport:1">
      ${bodyXml}
    </u:${action}>
  </s:Body>
</s:Envelope>`;
}

function escapeXml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

async function soapCall(action, bodyXml) {
  const res = await fetch(config.upnp.avTransportUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'text/xml; charset="utf-8"',
      SOAPACTION: `"urn:schemas-upnp-org:service:AVTransport:1#${action}"`,
    },
    body: buildSoapEnvelope(action, bodyXml),
  });
  if (!res.ok) throw new Error(`UPnP ${action} HTTP ${res.status}`);
}

export async function pushToSpeaker(track) {
  if (!config.upnp.enabled || !config.upnp.avTransportUrl || !track?.url) {
    return { pushed: false, reason: 'upnp_disabled_or_no_url' };
  }

  try {
    await soapCall(
      'SetAVTransportURI',
      `<InstanceID>0</InstanceID><CurrentURI>${escapeXml(track.url)}</CurrentURI><CurrentURIMetaData></CurrentURIMetaData>`
    );
    await soapCall('Play', `<InstanceID>0</InstanceID><Speed>1</Speed>`);
    return { pushed: true, device: config.upnp.deviceName };
  } catch (err) {
    console.warn(`[upnp] 推送到 ${config.upnp.deviceName} 失败:`, err.message);
    return { pushed: false, reason: err.message };
  }
}
