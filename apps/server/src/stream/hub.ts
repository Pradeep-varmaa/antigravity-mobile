import { SimpleWebSocketServer, WSClient } from './ws-server';
import { SessionManager } from '../sessions/manager';
import { ProjectScanner } from '../projects/scanner';
import { ClientEvent, ServerEvent } from '../../../../packages/protocol/src';

interface ClientContext {
  client: WSClient;
  activeSessionId?: string;
}

export class StreamHub {
  private clients: Map<string, ClientContext> = new Map();
  private sessionManager: SessionManager;
  private projectScanner: ProjectScanner;

  constructor(
    wsServer: SimpleWebSocketServer,
    sessionManager: SessionManager,
    projectScanner: ProjectScanner
  ) {
    this.sessionManager = sessionManager;
    this.projectScanner = projectScanner;

    wsServer.on('connection', (client: WSClient) => {
      this.handleConnection(client);
    });

    // Wire up session manager broadcast
    this.sessionManager.setBroadcastHandler((event: ServerEvent) => {
      this.broadcastToSession(event);
    });
  }

  private handleConnection(client: WSClient): void {
    const ctx: ClientContext = { client };
    this.clients.set(client.id, ctx);

    // Send initial projects and sessions list on connect
    this.sendProjects(ctx);
    this.sendSessions(ctx);

    client.on('message', async (raw: string) => {
      try {
        const event = JSON.parse(raw) as ClientEvent;
        const time = new Date().toLocaleTimeString();
        const sId = ('sessionId' in event && event.sessionId) || ctx.activeSessionId || 'none';
        console.log(`\x1b[35m📱 [MOBILE EVENT at ${time}]\x1b[0m Type: \x1b[32m${event.type}\x1b[0m (Session: ${sId})`);
        if (event.type === 'prompt') {
          console.log(`   💬 Prompt: "${event.text}"`);
        } else if (event.type === 'key') {
          console.log(`   ⌨️  Key pressed: ${event.key}`);
        } else if (event.type === 'approve') {
          console.log(`   ${event.choice === 'y' ? '✅ Approved' : '❌ Rejected'}`);
        } else if (event.type === 'create_session') {
          console.log(`   🚀 Create Session: ${event.projectPath || event.projectId}`);
        } else {
          console.log(`   📦 Payload:`, event);
        }

        await this.handleClientEvent(ctx, event);
      } catch (err) {
        console.error('Error handling client message:', err);
        this.sendToClient(ctx, {
          type: 'error',
          code: 'INVALID_EVENT',
          message: 'Malformed or invalid JSON event payload',
        });
      }
    });

    client.on('close', () => {
      this.clients.delete(client.id);
    });

    client.on('error', () => {
      this.clients.delete(client.id);
    });
  }

  private async handleClientEvent(ctx: ClientContext, event: ClientEvent): Promise<void> {
    switch (event.type) {
      case 'list_projects': {
        await this.sendProjects(ctx, event.refresh);
        break;
      }

      case 'list_sessions': {
        this.sendSessions(ctx);
        break;
      }

      case 'create_session': {
        let projectPath = event.projectPath;
        if (!projectPath && event.projectId) {
          const projects = await this.projectScanner.scan();
          const found = projects.find((p) => p.id === event.projectId);
          if (found) projectPath = found.path;
        }

        const session = this.sessionManager.createSession({
          projectId: event.projectId,
          projectPath,
          title: event.title,
        });

        // Set as active session for this client
        ctx.activeSessionId = session.id;

        // Notify client
        this.sendToClient(ctx, {
          type: 'session_created',
          session,
        });

        // Replay all startup buffered events (banner, prompt) immediately to client
        const active = this.sessionManager.getSession(session.id);
        if (active) {
          const replay = active.buffer.getSince(0);
          for (const ev of replay) {
            this.sendToClient(ctx, ev);
          }
        }

        // Broadcast updated session list to all clients
        this.broadcastAll({
          type: 'session_list',
          sessions: this.sessionManager.listSessions(),
        });
        break;
      }

      case 'attach_session': {
        const active = this.sessionManager.getSession(event.sessionId);

        if (active) {
          // Replay missed/recent events from buffer
          const replay = active.buffer.getSince(event.lastSeq || 0);
          for (const ev of replay) {
            this.sendToClient(ctx, ev);
          }
        }
        // Subscribe only after the replay: clients drop events that arrive out of order
        ctx.activeSessionId = event.sessionId;
        break;
      }

      case 'prompt': {
        const sId = event.sessionId || ctx.activeSessionId;
        if (!sId) {
          this.sendToClient(ctx, {
            type: 'error',
            code: 'NO_ACTIVE_SESSION',
            message: 'No session attached for prompt',
          });
          return;
        }
        this.sessionManager.writeInput(sId, event.text);
        break;
      }

      case 'key': {
        const sId = event.sessionId || ctx.activeSessionId;
        if (sId) {
          this.sessionManager.sendKey(sId, event.key);
        }
        break;
      }

      case 'approve': {
        const sId = event.sessionId || ctx.activeSessionId;
        if (sId) {
          this.sessionManager.approve(sId, event.choice, event.approvalId);
        }
        break;
      }

      case 'interrupt': {
        const sId = event.sessionId || ctx.activeSessionId;
        if (sId) {
          this.sessionManager.interrupt(sId);
        }
        break;
      }

      case 'resize': {
        const sId = event.sessionId || ctx.activeSessionId;
        if (sId) {
          this.sessionManager.resize(sId, event.cols, event.rows);
        }
        break;
      }

      case 'kill_session': {
        console.log(`\x1b[33m🗑️ [KILL SESSION]\x1b[0m ${event.sessionId}`);
        this.sessionManager.killSession(event.sessionId);
        this.broadcastAll({
          type: 'session_list',
          sessions: this.sessionManager.listSessions(),
        });
        break;
      }
    }
  }

  private async sendProjects(ctx: ClientContext, refresh: boolean = false): Promise<void> {
    const projects = await this.projectScanner.scan(refresh);
    // Attach active session counts
    const activeSessions = this.sessionManager.listSessions();
    for (const p of projects) {
      p.activeSessions = activeSessions.filter(
        (s) => s.projectId === p.id && s.status === 'running'
      ).length;
    }

    this.sendToClient(ctx, {
      type: 'projects_list',
      projects,
    });
  }

  private sendSessions(ctx: ClientContext): void {
    this.sendToClient(ctx, {
      type: 'session_list',
      sessions: this.sessionManager.listSessions(),
    });
  }

  public broadcastToSession(event: ServerEvent): void {
    const sId = 'sessionId' in event ? event.sessionId : undefined;
    const json = JSON.stringify(event);

    for (const ctx of this.clients.values()) {
      if (!sId || ctx.activeSessionId === sId) {
        ctx.client.send(json);
      }
    }
  }

  public broadcastAll(event: ServerEvent): void {
    const json = JSON.stringify(event);
    for (const ctx of this.clients.values()) {
      ctx.client.send(json);
    }
  }

  private sendToClient(ctx: ClientContext, event: ServerEvent): void {
    try {
      ctx.client.send(JSON.stringify(event));
    } catch {
      // Ignore write errors on closed sockets
    }
  }
}
