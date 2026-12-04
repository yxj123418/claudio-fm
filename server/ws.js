import {recordMusicWs} from './music-flow.js';
import crypto from 'node:crypto';

const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

/**
 * 零依赖轻量 RFC 6455 WebSocket 服务端（服务 WS /stream）
 * 支持文本帧广播、Ping/Pong 心跳与断线清理。
 */
export class StreamHub {
  constructor() {
    this.clients = new Set();
  }

  handleUpgrade(req, socket) {
    const key = req.headers['sec-websocket-key'];
    if (!key) {
      socket.destroy();
      return;
    }

    const accept = crypto
      .createHash('sha1')
      .update(key + WS_GUID)
      .digest('base64');

    const headers = [
      'HTTP/1.1 101 Switching Protocols',
      'Upgrade: websocket',
      'Connection: Upgrade',
      `Sec-WebSocket-Accept: ${accept}`,
      '\r\n',
    ].join('\r\n');

    socket.write(headers);
    this.clients.add(socket);

    socket.on('data', (buf) => {
      this._handleFrame(socket, buf);
    });

    const cleanup = () => {
      this.clients.delete(socket);
    };
    socket.on('close', cleanup);
    socket.on('end', cleanup);
    socket.on('error', cleanup);

    this.sendTo(socket, {
      type: 'connected',
      payload: { message: 'Connected to Claudio server', ts: new Date().toISOString() },
    });
  }

  _handleFrame(socket, buf) {
    if (!buf || buf.length < 2) return;
    const opcode = buf[0] & 0x0f;
    // 0x8 = close, 0x9 = ping
    if (opcode === 0x8) {
      this.clients.delete(socket);
      socket.end();
    } else if (opcode === 0x9) {
      // 回复 Pong
      const pong = Buffer.from([0x8a, 0x00]);
      socket.write(pong);
    }
  }

  _encodeTextFrame(text) {
    const payload = Buffer.from(text, 'utf8');
    const len = payload.length;
    let header;
    if (len < 126) {
      header = Buffer.from([0x81, len]);
    } else if (len < 65536) {
      header = Buffer.alloc(4);
      header[0] = 0x81;
      header[1] = 126;
      header.writeUInt16BE(len, 2);
    } else {
      header = Buffer.alloc(10);
      header[0] = 0x81;
      header[1] = 127;
      header.writeBigUInt64BE(BigInt(len), 2);
    }
    return Buffer.concat([header, payload]);
  }

  sendTo(socket, event) {
    if (socket.destroyed) {
      this.clients.delete(socket);
      return;
    }
    try {
      socket.write(this._encodeTextFrame(JSON.stringify(event)));
    } catch {
      this.clients.delete(socket);
    }
  }

  broadcast(type, payload) {
    recordMusicWs(type,payload);
    const frame = this._encodeTextFrame(JSON.stringify({ type, payload, ts: new Date().toISOString() }));
    for (const socket of this.clients) {
      if (socket.destroyed) {
        this.clients.delete(socket);
        continue;
      }
      try {
        socket.write(frame);
      } catch {
        this.clients.delete(socket);
      }
    }
  }
}

export const streamHub = new StreamHub();
