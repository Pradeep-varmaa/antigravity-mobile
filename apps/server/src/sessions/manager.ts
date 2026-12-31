import crypto from 'node:crypto';
import path from 'node:path';
import fs from 'node:fs';
import { IRunner } from './runner';
import { createRunner } from './runner-factory';
import { SessionBuffer } from '../stream/buffer';
import { Store, StoredSession } from '../store';
import { isPathAllowed } from '../projects/scanner';
import { PreviewTunnelManager } from '../preview/tunnel';
import { PushNotificationService } from '../notify/push';
import { AgentBridge, AgentUpdate } from './agent-bridge';
import { AcpAgent } from './acp-agent';
import {
  SessionInfo,
  SessionStatus,
  KEY_SEQUENCES,
  ServerEvent,
  SessionStreamInput,
} from '../../../../packages/protocol/src';

/** Agent turns longer than this send a push alert when they finish. */
const NOTIFY_AFTER_MS = 20_000;

export interface ActiveSession {
  info: SessionInfo;
  runner: IRunner;
  buffer: SessionBuffer;
  agent?: AcpAgent;
}

export class SessionManager {
  private activeSessions: Map<string, ActiveSession> = new Map();
  private deletedSessions: Set<string> = new Set();
  private store: Store;
  private tunnelManager?: PreviewTunnelManager;
  private pushService?: PushNotificationService;
  private agentBridge = new AgentBridge();
  private agentUpdateHandlers: Map<string, (update: AgentUpdate) => void> = new Map();
  private onBroadcast?: (event: ServerEvent) => void;

  constructor(
    store: Store,
    tunnelManager?: PreviewTunnelManager,
    pushService?: PushNotificationService
  ) {
    this.store = store;
    this.tunnelManager = tunnelManager;
    this.pushService = pushService;
    this.restoreFromStore();
  }

  public setBroadcastHandler(handler: (event: ServerEvent) => void): void {
    this.onBroadcast = handler;
  }

  private restoreFromStore(): void {
    const stored = this.store.listSessions();
    for (const s of stored) {
      // Mark previously running sessions as stopped on server restart
      if (s.status === 'running' || s.status === 'waiting') {
        s.status = 'stopped';
        this.store.saveSession(s);
      }
    }
  }

  public createSession(options: {
    projectId?: string;
    projectPath?: string;
    title?: string;
    command?: string;
    args?: string[];
  }): SessionInfo {
    const sessionId = 'sess_' + crypto.randomBytes(4).toString('hex');
    const projectPath = options.projectPath ? path.resolve(options.projectPath) : process.cwd();

    // Security boundary guard: prevent unauthorized path escape
    if (!isPathAllowed(projectPath)) {
      throw new Error(`Security Exception: Access to path '${projectPath}' is restricted.`);
    }

    const projectName = path.basename(projectPath);
    const projectId =
      options.projectId || crypto.createHash('md5').update(projectPath).digest('hex').slice(0, 12);
    const title = options.title || `${projectName} agy`;

    const now = Date.now();
    const info: SessionInfo = {
      id: sessionId,
      projectId,
      projectName,
      projectPath,
      title,
      status: 'running',
      createdAt: now,
      lastActiveAt: now,
    };

    const buffer = new SessionBuffer(sessionId, this.store);
    const runner = createRunner(sessionId);

    const activeSession: ActiveSession = {
      info,
      runner,
      buffer,
    };

    this.activeSessions.set(sessionId, activeSession);

    // Save to store
    this.saveToStore(info);

    // Setup runner listeners
    this.setupListeners(activeSession);

    // Check if agy is available, or fallback to an interactive shell or agy command
    const command = options.command || 'agy';
    runner.spawn({
      cwd: projectPath,
      command,
      args: options.args || [],
      cols: 80,
      rows: 24,
    });

    // Emit initial status
    const initStatus = buffer.append({
      type: 'status',
      sessionId,
      state: 'running',
    });
    this.emitEvent(initStatus);

    return info;
  }

  private setupListeners(activeSession: ActiveSession): void {
    const { info, runner, buffer } = activeSession;
    const sessionId = info.id;

    runner.onData((chunk: string) => {
      if (this.deletedSessions.has(sessionId)) return;
      info.lastActiveAt = Date.now();
      const outputEvent = buffer.append({
        type: 'output',
        sessionId,
        data: chunk,
      });
      this.emitEvent(outputEvent);

      // Status / approval detection heuristics
      this.detectStatus(activeSession, chunk);

      // Auto-detect dev server port in output logs
      this.detectDevServer(activeSession, chunk);
    });

    runner.onExit((code: number) => {
      if (this.deletedSessions.has(sessionId)) return;
      info.status = 'stopped';
      info.lastActiveAt = Date.now();
      this.saveToStore(info);

      const exitEvent = buffer.append({
        type: 'status',
        sessionId,
        state: 'stopped',
        reason: `Process exited with code ${code}`,
      });
      this.emitEvent(exitEvent);

      // Push notification on session exit
      this.pushService?.notifyAll({
        title: 'agy-mobile Task Done',
        body: `${info.title} has completed (code ${code})`,
        sessionId: info.id,
      }).catch(() => {});
    });
  }

  public reviveSession(stored: StoredSession): ActiveSession {
    const sessionId = stored.id;
    const buffer = new SessionBuffer(sessionId, this.store);
    const runner = createRunner(sessionId);

    const info: SessionInfo = {
      id: sessionId,
      projectId: stored.projectId,
      projectName: stored.projectName,
      projectPath: stored.projectPath,
      title: stored.title,
      status: 'idle',
      createdAt: stored.createdAt,
      lastActiveAt: Date.now(),
      previewUrl: stored.previewUrl,
      conversationId: stored.conversationId,
    };

    const activeSession: ActiveSession = {
      info,
      runner,
      buffer,
    };

    this.activeSessions.set(sessionId, activeSession);
    // Replaces a stale 'stopped', 'running' or 'waiting' left in the replayed history
    this.setStatus(activeSession, 'idle');
    this.setupListeners(activeSession);

    runner.spawn({
      cwd: stored.projectPath,
      command: 'agy',
      cols: 80,
      rows: 24,
    });

    return activeSession;
  }

  public getSession(sessionId: string): ActiveSession | undefined {
    let session = this.activeSessions.get(sessionId);
    if (!session) {
      const stored = this.store.getSession(sessionId);
      if (stored) {
        session = this.reviveSession(stored);
      }
    }
    return session;
  }

  public listSessions(): SessionInfo[] {
    const list: SessionInfo[] = [];
    // Include active sessions
    for (const session of this.activeSessions.values()) {
      list.push(session.info);
    }
    // Also include historical sessions from store not currently active
    const stored = this.store.listSessions();
    for (const s of stored) {
      if (!this.activeSessions.has(s.id)) {
        list.push({
          id: s.id,
          projectId: s.projectId,
          projectName: s.projectName,
          projectPath: s.projectPath,
          title: s.title,
          status: s.status as SessionStatus,
          createdAt: s.createdAt,
          lastActiveAt: s.lastActiveAt,
          previewUrl: s.previewUrl,
          conversationId: s.conversationId,
        });
      }
    }
    return list;
  }

  public writeInput(sessionId: string, text: string): boolean {
    let session = this.activeSessions.get(sessionId);
    if (!session) {
      const stored = this.store.getSession(sessionId);
      if (stored) {
        session = this.reviveSession(stored);
      } else {
        console.warn(`[SessionManager] writeInput failed: session ${sessionId} not found`);
        return false;
      }
    }

    // Echo the user prompt to the terminal stream immediately
    const echoText = `\r\n\x1b[32m> ${text}\x1b[0m\r\n`;
    const echoEvent = session.buffer.append({
      type: 'output',
      sessionId,
      data: echoText,
    });
    this.emitEvent(echoEvent);

    // Store the prompt as a chat message too, so chat history survives a reload
    this.emit(session, {
      type: 'message',
      sessionId,
      message: { id: crypto.randomUUID(), role: 'user', content: text, timestamp: Date.now() },
    });

    const trimmed = text.trim();

    // While the agent waits for approval, a typed y/n answers it
    const pendingApproval = session.agent?.pendingApproval;
    if (pendingApproval && /^(y|yes|n|no)$/i.test(trimmed)) {
      return this.approve(sessionId, /^y/i.test(trimmed) ? 'y' : 'n', pendingApproval.id);
    }

    // Check if input is a direct terminal command (starts with ! or $ or standard shell command)
    const isShellCommand =
      trimmed.startsWith('!') ||
      trimmed.startsWith('$') ||
      /^(dir|ls|cd|pwd|echo|npm|pnpm|yarn|git|node|python|pip|cat|curl|powershell|cmd|cls|clear)(\s|$)/i.test(trimmed);

    if (isShellCommand) {
      // If runner is not running, restart it
      if (!session.runner.isRunning) {
        session.info.status = 'running';
        this.saveToStore(session.info);
        session.runner.spawn({
          cwd: session.info.projectPath,
          command: 'agy',
          cols: 80,
          rows: 24,
        });
      }

      const cleanCmd = trimmed.replace(/^[!$]\s*/, '');
      session.runner.write(cleanCmd.endsWith('\n') ? cleanCmd : cleanCmd + '\n');
      session.info.lastActiveAt = Date.now();
      return true;
    }

    // Otherwise, route directly to the Antigravity AI Agent!
    const cleanPrompt = trimmed.replace(/^agy\s+/i, '').trim();
    if (!cleanPrompt) {
      return true;
    }
    this.handleAgentPrompt(session, cleanPrompt);
    return true;
  }

  /** Appends an event to the session and broadcasts it, unless the session was deleted. */
  private emit(session: ActiveSession, event: SessionStreamInput): void {
    if (this.deletedSessions.has(session.info.id)) return;
    this.emitEvent(session.buffer.append(event));
  }

  private emitOutput(session: ActiveSession, data: string): void {
    this.emit(session, { type: 'output', sessionId: session.info.id, data });
  }

  private emitAssistantMessage(session: ActiveSession, content: string): void {
    this.emit(session, {
      type: 'message',
      sessionId: session.info.id,
      message: { id: crypto.randomUUID(), role: 'assistant', content, timestamp: Date.now() },
    });
  }

  private setStatus(
    session: ActiveSession,
    state: SessionStatus,
    approval?: { id: string; title: string }
  ): void {
    session.info.status = state;
    this.saveToStore(session.info);
    this.emit(session, {
      type: 'status',
      sessionId: session.info.id,
      state,
      ...(approval ? { prompt: approval.title, approvalId: approval.id } : {}),
    });
  }

  private async handleAgentPrompt(session: ActiveSession, prompt: string): Promise<void> {
    if (session.agent?.isBusy) {
      const notice = 'The agent is still working. Wait for it to finish, or press ^C (Stop) first.';
      this.emitOutput(session, `\r\n\x1b[33m${notice}\x1b[0m\r\n`);
      this.emitAssistantMessage(session, notice);
      return;
    }

    const sessionId = session.info.id;
    this.setStatus(session, 'running');
    this.emitOutput(session, `\r\n\x1b[36m⏳ Processing...\x1b[0m\r\n`);

    const startedAt = Date.now();
    let section: AgentUpdate['type'] | null = null;
    let accumulatedContent = '';

    const finish = (outcome: 'done' | 'cancelled') => {
      if (outcome === 'cancelled') {
        this.emitOutput(session, `\r\n\x1b[33m⏹ Stopped\x1b[0m`);
        accumulatedContent += '\n\n⏹ Stopped';
      }
      this.emitOutput(session, '\r\n');
      // Send the full response to ChatView once (it does not show streamed output)
      if (accumulatedContent.trim()) {
        this.emitAssistantMessage(session, accumulatedContent.trim());
      }
      this.setStatus(session, 'idle');

      // Short turns finish while the user is still looking at the screen
      if (outcome === 'done' && Date.now() - startedAt > NOTIFY_AFTER_MS) {
        this.pushService?.notifyAll({
          title: '✅ agy finished',
          body: `${session.info.title}: ${accumulatedContent.trim().slice(0, 200) || 'Task complete'}`,
          sessionId,
          tag: `agy-done-${sessionId}`,
        }).catch(() => {});
      }
    };

    const onUpdate = (update: AgentUpdate) => {
      session.info.lastActiveAt = Date.now();
      const isNewSection = section !== update.type;
      section = update.type;

      if (update.type === 'thinking') {
        const header = isNewSection ? `\r\n\x1b[35m🧠 [Thinking]:\x1b[0m ` : '';
        this.emitOutput(session, header + update.text);
      } else if (update.type === 'tool') {
        this.emitOutput(session, `\r\n\x1b[33m⚙️ [Tool]:\x1b[0m ${update.text}\r\n`);
      } else if (update.type === 'content') {
        const header = isNewSection ? `\r\n\x1b[32m🤖 [agy]:\x1b[0m\r\n` : '';
        if (isNewSection && accumulatedContent) accumulatedContent += '\n\n';
        accumulatedContent += update.text;
        this.emitOutput(session, header + update.text);
      } else if (update.type === 'done') {
        finish('done');
      }
    };

    const cliPath = this.agentBridge.getAgyCliPath();
    try {
      if (cliPath) {
        const agent = this.getAgent(session, cliPath);
        this.agentUpdateHandlers.set(session.info.id, onUpdate);
        finish(await agent.prompt(prompt));
      } else if (session.info.conversationId) {
        await this.agentBridge.sendMessage(session.info.conversationId, prompt, onUpdate);
      } else {
        session.info.conversationId = await this.agentBridge.startConversation(
          `${session.info.projectName} Mobile Session`,
          prompt,
          onUpdate
        );
        this.saveToStore(session.info);
      }
    } catch (err: any) {
      console.error('[Agent Error]:', err.message);
      const hint = cliPath
        ? 'Check that agy works in a terminal on your PC, then try again.'
        : 'Please ensure your Antigravity desktop IDE application is running on your PC.';
      this.emitOutput(session, `\r\n\x1b[31m❌ [Error]:\x1b[0m ${err.message}\r\n${hint}\r\n`);
      this.emitAssistantMessage(session, `⚠️ ${err.message}\n\n${hint}`);
      this.setStatus(session, 'idle');
    }
  }

  private getAgent(session: ActiveSession, cliPath: string): AcpAgent {
    if (!session.agent) {
      const { info } = session;
      session.agent = new AcpAgent(cliPath, info.projectPath, info.conversationId, {
        onUpdate: (update) => this.agentUpdateHandlers.get(info.id)?.(update),
        onConversation: (conversationId) => {
          info.conversationId = conversationId;
          this.saveToStore(info);
        },
        onApproval: (approval) => {
          if (!approval) {
            this.setStatus(session, 'running');
            return;
          }
          this.setStatus(session, 'waiting', approval);
          this.notifyApprovalNeeded(info, approval.title);
        },
      });
    }
    return session.agent;
  }

  private notifyApprovalNeeded(info: SessionInfo, command?: string): void {
    this.pushService?.notifyAll({
      title: '⚠️ agy Approval Required',
      body: command ? `${info.title}: ${command.slice(0, 300)}` : `${info.title} requires confirmation [y/N]`,
      sessionId: info.id,
      tag: 'agy-approval',
    }).catch(() => {});
  }

  public sendKey(sessionId: string, keyName: string): boolean {
    if (keyName === 'ctrl_c') return this.interrupt(sessionId);

    const session = this.activeSessions.get(sessionId);
    if (!session || !session.runner.isRunning) return false;

    const seq = KEY_SEQUENCES[keyName];
    if (seq) {
      session.runner.write(seq);
      return true;
    }
    return false;
  }

  public approve(sessionId: string, choice: 'y' | 'n', approvalId?: string): boolean {
    const session = this.activeSessions.get(sessionId);
    if (!session) return false;

    // An ID ties the answer to the request the user saw, so a double tap or a
    // second device can never approve the next command unseen.
    const pending = session.agent?.pendingApproval;
    if (approvalId || pending) {
      if (approvalId && session.agent?.resolveApproval(approvalId, choice === 'y')) return true;
      // Out of date: resend the real state so the client's banner corrects itself
      if (pending) this.setStatus(session, 'waiting', pending);
      else this.setStatus(session, session.agent?.isBusy ? 'running' : 'idle');
      return false;
    }

    if (!session.runner.isRunning) return false;

    session.runner.write(choice + '\n');
    session.info.status = 'running';
    this.saveToStore(session.info);

    const statusEvent = session.buffer.append({
      type: 'status',
      sessionId,
      state: 'running',
    });
    this.emitEvent(statusEvent);
    return true;
  }

  public interrupt(sessionId: string): boolean {
    const session = this.activeSessions.get(sessionId);
    if (!session) return false;

    // Stop the agent if it is working, otherwise pass Ctrl+C to the shell
    if (session.agent?.cancel()) return true;
    if (!session.runner.isRunning) return false;

    session.runner.interrupt();
    return true;
  }

  public resize(sessionId: string, cols: number, rows: number): void {
    const session = this.activeSessions.get(sessionId);
    if (session && session.runner.isRunning) {
      session.runner.resize(cols, rows);
    }
  }

  public killSession(sessionId: string): boolean {
    this.deletedSessions.add(sessionId);
    const session = this.activeSessions.get(sessionId);
    if (session) {
      session.agent?.dispose();
      this.agentUpdateHandlers.delete(sessionId);
      session.runner.kill();
      this.activeSessions.delete(sessionId);
    }
    this.store.deleteSession(sessionId);
    return true;
  }

  private detectStatus(session: ActiveSession, chunk: string): void {
    // Regex heuristics for approval / confirmation prompts
    const waitingPatterns = [
      /\[y\/N\]/i,
      /\[Y\/n\]/i,
      /\(y\/n\)/i,
      /proceed\s*\?/i,
      /Do you want to run/i,
      /Allow this action\?/i,
      /Approve\s*\(y\)/i,
      /Press Enter to continue/i,
    ];

    for (const pattern of waitingPatterns) {
      if (pattern.test(chunk)) {
        session.info.status = 'waiting';
        this.saveToStore(session.info);

        const event = session.buffer.append({
          type: 'status',
          sessionId: session.info.id,
          state: 'waiting',
          prompt: 'Approval or confirmation required',
        });
        this.emitEvent(event);

        // Push notification on approval prompt
        this.notifyApprovalNeeded(session.info);
        return;
      }
    }
  }

  private detectDevServer(session: ActiveSession, chunk: string): void {
    if (!this.tunnelManager) return;
    if (session.info.previewUrl) return; // Already running preview

    // Look for dev server markers: e.g. "http://localhost:3000", "Local: http://localhost:5173"
    const match = chunk.match(/(?:localhost|127\.0\.0\.1|0\.0\.0\.0):(\d{4,5})/i);
    if (match) {
      const port = parseInt(match[1], 10);
      if (port && port !== 3003 && port >= 1024) {
        // Public tunnels are opt-in: program output alone must not expose a port
        const allowPublic = process.env.AGY_PUBLIC_PREVIEWS === '1';
        this.startPreview(session.info.id, port, allowPublic).catch(() => {});
      }
    }
  }

  public async startPreview(
    sessionId: string,
    port?: number,
    isPublic: boolean = false
  ): Promise<string | undefined> {
    const session = this.activeSessions.get(sessionId);
    if (!session || !this.tunnelManager) return undefined;

    const targetPort = port || 3000;
    try {
      const tunnel = isPublic
        ? await this.tunnelManager.startTunnel(targetPort)
        : this.tunnelManager.getLanPreview(targetPort);
      session.info.previewUrl = tunnel.url;
      this.saveToStore(session.info);

      const previewEvent = session.buffer.append({
        type: 'preview_ready',
        sessionId,
        port: targetPort,
        url: tunnel.url,
      });
      this.emitEvent(previewEvent);
      return tunnel.url;
    } catch (err) {
      console.error('Failed to establish preview tunnel:', err);
      return undefined;
    }
  }

  private saveToStore(info: SessionInfo): void {
    if (this.deletedSessions.has(info.id)) return; // a late update must not restore it
    const stored: StoredSession = {
      id: info.id,
      projectId: info.projectId,
      projectName: info.projectName,
      projectPath: info.projectPath,
      title: info.title,
      status: info.status,
      createdAt: info.createdAt,
      lastActiveAt: info.lastActiveAt,
      previewUrl: info.previewUrl,
      conversationId: info.conversationId,
    };
    this.store.saveSession(stored);
  }

  private emitEvent(event: ServerEvent): void {
    if (this.onBroadcast) {
      this.onBroadcast(event);
    }
  }
}
