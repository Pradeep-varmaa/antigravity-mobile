import http from 'node:http';
import os from 'node:os';
import { Store } from './store';
import { ProjectScanner } from './projects/scanner';
import { getFileDiff, getProjectChanges } from './projects/changes';
import { SessionManager } from './sessions/manager';
import { SimpleWebSocketServer } from './stream/ws-server';
import { StreamHub } from './stream/hub';
import { AuthManager } from './auth';
import { PreviewTunnelManager } from './preview/tunnel';
import { PushNotificationService } from './notify/push';
import { generateQRCodeMatrix, renderQRTerminal } from './auth/qr';

const PORT = parseInt(process.env.PORT || '3003', 10);
const HOST = process.env.HOST || '0.0.0.0';

// Ignore socket aborts from clients disconnecting abruptly
process.on('uncaughtException', (err: any) => {
  if (
    err?.code === 'ECONNABORTED' ||
    err?.code === 'ECONNRESET' ||
    err?.code === 'EPIPE' ||
    err?.message?.includes('ECONNABORTED')
  ) {
    return;
  }
  console.error('Uncaught Exception:', err);
});

async function bootstrap() {
  const store = new Store();
  const projectScanner = new ProjectScanner();
  const tunnelManager = new PreviewTunnelManager();
  const pushService = new PushNotificationService(store);
  const sessionManager = new SessionManager(store, tunnelManager, pushService);
  const authManager = new AuthManager();

  // Create HTTP Server
  const server = http.createServer(async (req, res) => {
    // Enable CORS
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    const clientIp = req.socket.remoteAddress || req.headers['x-forwarded-for'] || 'unknown';
    const time = new Date().toLocaleTimeString();
    console.log(`\x1b[36m📱 [HTTP ${req.method}]\x1b[0m ${url.pathname} from ${clientIp} at ${time}`);

    // Helper to read JSON request body
    const readBody = async (): Promise<any> => {
      return new Promise((resolve) => {
        let body = '';
        req.on('data', (chunk) => (body += chunk));
        req.on('end', () => {
          try {
            resolve(JSON.parse(body));
          } catch {
            resolve({});
          }
        });
      });
    };

    // Public health check
    if (url.pathname === '/api/health') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, uptime: process.uptime() }));
      return;
    }

    // Login endpoint
    if (url.pathname === '/api/auth/login' && req.method === 'POST') {
      const { email, key } = (await readBody()) || {};
      console.log(`\x1b[33m🔐 [AUTH LOGIN]\x1b[0m Attempt for email: "${email}" from ${clientIp}`);
      const session = authManager.verifyCredentials(email, key);

      if (session) {
        console.log(`\x1b[32m✅ [AUTH SUCCESS]\x1b[0m Successfully verified: "${session.email}"`);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, token: session.token, email: session.email }));
      } else {
        console.warn(`\x1b[31m❌ [AUTH FAILED]\x1b[0m Invalid key/PIN for: "${email}" from ${clientIp}`);
        const retryAfter = authManager.getPinLockoutSeconds();
        if (retryAfter > 0) {
          res.writeHead(429, { 'Content-Type': 'application/json', 'Retry-After': String(retryAfter) });
          res.end(
            JSON.stringify({
              ok: false,
              message: `Too many wrong PINs. Try again in ${Math.ceil(retryAfter / 60)} min, or scan the QR code.`,
            })
          );
          return;
        }
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            ok: false,
            message: 'Invalid access key or passcode. Check your server console output.',
          })
        );
      }
      return;
    }

    // Auth verification endpoint
    if (url.pathname === '/api/auth/verify') {
      const token = (req.headers['authorization'] || '').replace('Bearer ', '') || url.searchParams.get('token');
      const session = authManager.getSession(token || undefined);

      if (session || authManager.verifyToken(token || undefined)) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, email: session?.email || authManager.getEmail() }));
      } else {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, message: 'Invalid or expired session token' }));
      }
      return;
    }

    // Protected endpoints: check token
    const token = (req.headers['authorization'] || '').replace('Bearer ', '') || url.searchParams.get('token');
    if (!authManager.verifyToken(token || undefined)) {
      res.writeHead(401, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Unauthorized: Authentication token required.' }));
      return;
    }

    if (url.pathname === '/api/projects') {
      const refresh = url.searchParams.get('refresh') === 'true';
      const projects = await projectScanner.scan(refresh);
      const activeSessions = sessionManager.listSessions();
      for (const p of projects) {
        p.activeSessions = activeSessions.filter(
          (s) => s.projectId === p.id && s.status === 'running'
        ).length;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ projects }));
      return;
    }

    if (url.pathname === '/api/sessions') {
      const sessions = sessionManager.listSessions();
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ sessions }));
      return;
    }

    if (url.pathname === '/api/sessions/kill' && req.method === 'POST') {
      const { sessionId } = await readBody();
      if (!sessionId) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'sessionId is required' }));
        return;
      }
      const ok = sessionManager.killSession(sessionId);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok, sessions: sessionManager.listSessions() }));
      return;
    }

    // Uncommitted git changes in a session's project, or one file's diff with &path=
    if (url.pathname === '/api/sessions/changes') {
      const reply = (status: number, body: unknown) => {
        res.writeHead(status, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(body));
      };
      const session = sessionManager.listSessions().find((s) => s.id === url.searchParams.get('sessionId'));
      if (!session) return reply(404, { error: 'Session not found' });
      try {
        const filePath = url.searchParams.get('path');
        if (!filePath) return reply(200, await getProjectChanges(session.projectPath));
        const diff = await getFileDiff(session.projectPath, filePath);
        return diff ? reply(200, diff) : reply(404, { error: 'This file no longer has changes' });
      } catch (err) {
        return reply(500, { error: (err as Error).message });
      }
    }

    // History search endpoint
    if (url.pathname === '/api/sessions/history') {
      const query = url.searchParams.get('q') || '';
      const limit = parseInt(url.searchParams.get('limit') || '30', 10);
      const results = store.searchHistory(query, limit);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ query, count: results.length, results }));
      return;
    }

    // Web Push: Get VAPID public key
    if (url.pathname === '/api/notify/vapid-key') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ publicKey: pushService.getPublicKey() }));
      return;
    }

    // Web Push: Subscribe endpoint
    if (url.pathname === '/api/notify/subscribe' && req.method === 'POST') {
      const body = await readBody();
      if (body?.endpoint && body?.keys?.p256dh && body?.keys?.auth) {
        pushService.registerSubscription(body);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, message: 'Push subscription registered' }));
      } else {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Invalid subscription payload' }));
      }
      return;
    }

    // Web Push: Unsubscribe endpoint
    if (url.pathname === '/api/notify/unsubscribe' && req.method === 'POST') {
      const body = await readBody();
      if (body?.endpoint) {
        pushService.unregisterSubscription(body.endpoint);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true }));
      } else {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Endpoint required' }));
      }
      return;
    }

    // Web Push: Test notification
    if (url.pathname === '/api/notify/test' && req.method === 'POST') {
      await pushService.notifyAll({
        title: '🔔 agy-mobile Test',
        body: 'Push notifications are connected and working!',
      });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, message: 'Test notification triggered' }));
      return;
    }

    // Start Preview Tunnel endpoint
    if (url.pathname === '/api/preview/start' && req.method === 'POST') {
      const { sessionId, port } = await readBody();
      if (!sessionId) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'sessionId is required' }));
        return;
      }
      const url = await sessionManager.startPreview(sessionId, port, true);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: !!url, url }));
      return;
    }

    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Not found' }));
  });

  // Attach WebSocket Server with Auth Manager
  const wsServer = new SimpleWebSocketServer(server, authManager);
  new StreamHub(wsServer, sessionManager, projectScanner);

  server.listen(PORT, HOST, () => {
    // Determine primary network IP
    const interfaces = os.networkInterfaces();
    let lanIp = '127.0.0.1';
    for (const name of Object.keys(interfaces)) {
      for (const iface of interfaces[name] || []) {
        if (iface.family === 'IPv4' && !iface.internal) {
          if (lanIp === '127.0.0.1' && !iface.address.startsWith('172.28')) {
            lanIp = iface.address;
          }
        }
      }
    }
    // Fallback if not set
    if (lanIp === '127.0.0.1') {
      for (const name of Object.keys(interfaces)) {
        for (const iface of interfaces[name] || []) {
          if (iface.family === 'IPv4' && !iface.internal) {
            lanIp = iface.address;
            break;
          }
        }
      }
    }

    const quickLoginUrl = `http://${lanIp}:3000?token=${authManager.getToken()}`;

    console.log(`\n======================================================`);
    console.log(`🚀 agy-mobile server running at:`);
    console.log(`   - Local:         http://localhost:${PORT}`);
    console.log(`   - Network:       http://${lanIp}:${PORT}`);

    console.log(`\n🔐 Authentication Credentials:`);
    console.log(`   - User Email:    ${authManager.getEmail()}`);
    console.log(`   - Mobile PIN:    ${authManager.getPin()}`);
    console.log(`   - Master Token:  ${authManager.getToken()}`);
    console.log(`   - Quick Login:   ${quickLoginUrl}`);

    // Render Terminal QR Code for effortless camera pairing
    try {
      const qrMatrix = generateQRCodeMatrix(quickLoginUrl);
      const qrAnsi = renderQRTerminal(qrMatrix);
      console.log(`\n📱 SCAN WITH YOUR PHONE CAMERA TO PAIR INSTANTLY:`);
      console.log(qrAnsi);
    } catch {
      // Ignore QR render fallback
    }

    console.log(`======================================================\n`);
  });
}

bootstrap().catch((err) => {
  console.error('Fatal startup error:', err);
  process.exit(1);
});
