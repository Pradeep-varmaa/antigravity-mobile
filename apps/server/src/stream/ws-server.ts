import http from 'node:http';
import crypto from 'node:crypto';
import net from 'node:net';
import { EventEmitter } from 'node:events';
import { AuthManager } from '../auth';

export interface WSClient extends EventEmitter {
  id: string;
  send(data: string): void;
  close(): void;
  isAlive: boolean;
  userEmail?: string;
}

export class SimpleWebSocketServer extends EventEmitter {
  private clients: Set<WSClient> = new Set();
  private authManager: AuthManager;

  constructor(server: http.Server, authManager: AuthManager) {
    super();
    this.authManager = authManager;

    server.on('upgrade', (req: http.IncomingMessage, socket: net.Socket) => {
      this.handleUpgrade(req, socket);
    });
  }

  private handleUpgrade(req: http.IncomingMessage, socket: net.Socket): void {
    const upgrade = req.headers['upgrade'];
    if (!upgrade || upgrade.toLowerCase() !== 'websocket') {
      socket.destroy();
      return;
    }

    // Authenticate token from query string or headers
    const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    const token = url.searchParams.get('token') || (req.headers['authorization'] || '').replace('Bearer ', '');
    const clientIp = socket.remoteAddress || 'unknown';

    if (!this.authManager.verifyToken(token)) {
      console.warn(`\x1b[31m📱 [WS REJECTED 401]\x1b[0m Unauthorized connection attempt from ${clientIp}`);
      this.rejectUnauthorized(req, socket);
      return;
    }

    console.log(`\x1b[32m📱 [WS CONNECTED]\x1b[0m Client upgrade from IP: ${clientIp}`);
    if (!this.acceptHandshake(req, socket)) return;

    const userSession = this.authManager.getSession(token);
    const client = this.createClient(socket, req, userSession?.email);
    this.clients.add(client);
    this.emit('connection', client, req);
  }

  /**
   * Browsers hide the HTTP status of a failed handshake, so a 401 looks the same as
   * the server being down. Accept, then close at once with a code the client can read.
   * No client is created, so nothing sent on this socket is ever processed.
   */
  private rejectUnauthorized(req: http.IncomingMessage, socket: net.Socket): void {
    socket.on('error', () => socket.destroy());
    if (!this.acceptHandshake(req, socket)) return;
    const reason = Buffer.from('Unauthorized');
    const payload = Buffer.alloc(2 + reason.length);
    payload.writeUInt16BE(4401, 0);
    reason.copy(payload, 2);
    this.sendFrame(socket, 0x8, payload);
    socket.end();
    socket.resume(); // discard anything the client sends
    setTimeout(() => socket.destroy(), 2000).unref();
  }

  private acceptHandshake(req: http.IncomingMessage, socket: net.Socket): boolean {
    const key = req.headers['sec-websocket-key'];
    if (!key) {
      socket.destroy();
      return false;
    }

    const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
    const acceptKey = crypto.createHash('sha1').update(key + GUID).digest('base64');

    const responseHeaders = [
      'HTTP/1.1 101 Switching Protocols',
      'Upgrade: websocket',
      'Connection: Upgrade',
      `Sec-WebSocket-Accept: ${acceptKey}`,
      '\r\n',
    ];

    try {
      socket.write(responseHeaders.join('\r\n'));
    } catch {
      socket.destroy();
      return false;
    }
    return true;
  }

  private createClient(socket: net.Socket, _req: http.IncomingMessage, userEmail?: string): WSClient {
    const emitter = new EventEmitter() as WSClient;
    emitter.id = crypto.randomUUID();
    emitter.isAlive = true;
    emitter.userEmail = userEmail;

    // Attach default error handler on emitter so it never throws Unhandled 'error'
    emitter.on('error', () => {
      emitter.isAlive = false;
      this.clients.delete(emitter);
    });

    let buffer = Buffer.alloc(0);

    socket.on('data', (chunk: Buffer) => {
      buffer = Buffer.concat([buffer, chunk]);

      while (buffer.length >= 2) {
        const firstByte = buffer[0];
        const secondByte = buffer[1];
        const opcode = firstByte & 0x0f;
        const isMasked = (secondByte & 0x80) !== 0;
        let payloadLength = secondByte & 0x7f;

        let offset = 2;
        if (payloadLength === 126) {
          if (buffer.length < 4) break;
          payloadLength = buffer.readUInt16BE(2);
          offset = 4;
        } else if (payloadLength === 127) {
          if (buffer.length < 10) break;
          payloadLength = Number(buffer.readBigUInt64BE(2));
          offset = 10;
        }

        let maskKey: Buffer | null = null;
        if (isMasked) {
          if (buffer.length < offset + 4) break;
          maskKey = buffer.subarray(offset, offset + 4);
          offset += 4;
        }

        if (buffer.length < offset + payloadLength) break;

        const payload = buffer.subarray(offset, offset + payloadLength);
        buffer = buffer.subarray(offset + payloadLength);

        // Unmask if masked
        if (isMasked && maskKey) {
          for (let i = 0; i < payload.length; i++) {
            payload[i] ^= maskKey[i % 4];
          }
        }

        // Handle opcodes
        if (opcode === 0x8) {
          // Close frame
          emitter.isAlive = false;
          this.clients.delete(emitter);
          try {
            socket.end();
          } catch {}
          emitter.emit('close');
          return;
        } else if (opcode === 0x9) {
          // Ping -> send Pong
          this.sendFrame(socket, 0xa, payload);
        } else if (opcode === 0x1) {
          // Text frame
          const text = payload.toString('utf-8');
          emitter.emit('message', text);
        }
      }
    });

    socket.on('close', () => {
      emitter.isAlive = false;
      this.clients.delete(emitter);
      emitter.emit('close');
    });

    socket.on('error', (err) => {
      emitter.isAlive = false;
      this.clients.delete(emitter);
      try {
        socket.destroy();
      } catch {}
      if (emitter.listenerCount('error') > 0) {
        emitter.emit('error', err);
      }
    });

    emitter.send = (data: string) => {
      if (!socket.destroyed && socket.writable && emitter.isAlive) {
        const payloadBuf = Buffer.from(data, 'utf-8');
        this.sendFrame(socket, 0x1, payloadBuf);
      }
    };

    emitter.close = () => {
      emitter.isAlive = false;
      this.clients.delete(emitter);
      if (!socket.destroyed && socket.writable) {
        this.sendFrame(socket, 0x8, Buffer.alloc(0));
        try {
          socket.end();
        } catch {}
      }
    };

    return emitter;
  }

  private sendFrame(socket: net.Socket, opcode: number, payload: Buffer): void {
    if (socket.destroyed || !socket.writable) return;

    const len = payload.length;
    let header: Buffer;

    if (len < 126) {
      header = Buffer.alloc(2);
      header[0] = 0x80 | (opcode & 0x0f);
      header[1] = len;
    } else if (len <= 0xffff) {
      header = Buffer.alloc(4);
      header[0] = 0x80 | (opcode & 0x0f);
      header[1] = 126;
      header.writeUInt16BE(len, 2);
    } else {
      header = Buffer.alloc(10);
      header[0] = 0x80 | (opcode & 0x0f);
      header[1] = 127;
      header.writeBigUInt64BE(BigInt(len), 2);
    }

    try {
      socket.write(Buffer.concat([header, payload]), (err) => {
        if (err) {
          try {
            socket.destroy();
          } catch {}
        }
      });
    } catch {
      try {
        socket.destroy();
      } catch {}
    }
  }
}
