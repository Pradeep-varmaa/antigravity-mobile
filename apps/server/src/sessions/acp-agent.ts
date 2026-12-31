import { spawn, spawnSync, ChildProcessWithoutNullStreams } from 'node:child_process';
import readline from 'node:readline';
import type { AgentUpdate } from './agent-bridge';

// Drives one long-lived `agy acp` process over the Agent Client Protocol
// (newline-delimited JSON-RPC on stdio). Unlike `agy -p`, which runs commands
// without asking, ACP sends permission requests and supports cancelling a turn.

/** How long a cancelled turn may take to stop before its process is killed. */
const CANCEL_GRACE_MS = 5000;

interface PermissionOption {
  optionId: string;
  name: string;
  kind: string;
}

interface PendingPermission {
  id: string;
  rpcId: string | number;
  title: string;
  options: PermissionOption[];
}

interface PendingCall {
  resolve: (result: any) => void;
  reject: (err: Error) => void;
}

export interface AcpAgentHandlers {
  onUpdate: (update: AgentUpdate) => void;
  onConversation: (conversationId: string) => void;
  /** The approval the user should answer now, or null once none is outstanding. */
  onApproval: (approval: { id: string; title: string } | null) => void;
}

export class AcpAgent {
  private child: ChildProcessWithoutNullStreams | null = null;
  private calls: Map<number, PendingCall> = new Map();
  private permissions: PendingPermission[] = [];
  private nextCallId = 0;
  private nextPermissionId = 0;
  private sessionId: string | null = null;
  private turnActive = false;
  private cancelled = false;
  private disposed = false;
  private cancelTimer: NodeJS.Timeout | null = null;
  private readonly instanceId = Date.now().toString(36);

  constructor(
    private readonly cliPath: string,
    private readonly cwd: string,
    private conversationId: string | undefined,
    private readonly handlers: AcpAgentHandlers
  ) {}

  public get isBusy(): boolean {
    return this.turnActive;
  }

  public get pendingApproval(): { id: string; title: string } | null {
    const first = this.permissions[0];
    return first ? { id: first.id, title: first.title } : null;
  }

  /** Runs one turn. Resolves with whether it completed or was stopped by the user. */
  public async prompt(text: string): Promise<'done' | 'cancelled'> {
    if (this.turnActive) throw new Error('The agent is already working.');
    this.turnActive = true;
    this.cancelled = false;
    try {
      const sessionId = await this.ensureSession();
      if (this.cancelled) return 'cancelled';
      const result = await this.call('session/prompt', {
        sessionId,
        prompt: [{ type: 'text', text }],
      });
      return this.cancelled || result?.stopReason === 'cancelled' ? 'cancelled' : 'done';
    } catch (err) {
      if (this.cancelled) return 'cancelled';
      throw err;
    } finally {
      this.turnActive = false;
      if (this.cancelTimer) clearTimeout(this.cancelTimer);
      this.cancelTimer = null;
    }
  }

  /** Stops the current turn. Returns false if nothing was running. */
  public cancel(): boolean {
    if (!this.turnActive) return false;
    if (this.cancelled) return true;
    this.cancelled = true;

    if (this.sessionId) {
      this.send({ method: 'session/cancel', params: { sessionId: this.sessionId } });
    }
    for (const p of this.permissions.splice(0)) this.answer(p, null);

    this.cancelTimer = setTimeout(() => this.killProcess(), CANCEL_GRACE_MS);
    return true;
  }

  /** Answers one specific permission request. Returns false if it is no longer pending. */
  public resolveApproval(id: string, allow: boolean): boolean {
    const index = this.permissions.findIndex((p) => p.id === id);
    if (index === -1) return false;
    const [permission] = this.permissions.splice(index, 1);

    // Only ever pick the one-time options, so a tap never grants a lasting permission
    const kind = allow ? 'allow_once' : 'reject_once';
    const option = permission.options.find((o) => o.kind === kind);
    if (allow && !option) {
      this.handlers.onUpdate({
        type: 'tool',
        text: 'This request has no one-time approval, so it was declined. Answer it on your PC.',
      });
    }
    this.answer(permission, option?.optionId ?? null);
    this.handlers.onApproval(this.pendingApproval);
    return true;
  }

  public dispose(): void {
    this.disposed = true;
    this.cancelled = true;
    this.killProcess();
  }

  private answer(permission: PendingPermission, optionId: string | null): void {
    this.send({
      id: permission.rpcId,
      result: { outcome: optionId ? { outcome: 'selected', optionId } : { outcome: 'cancelled' } },
    });
  }

  private async ensureSession(): Promise<string> {
    if (this.child && this.sessionId) return this.sessionId;
    if (!this.child) this.startProcess();

    await this.call('initialize', {
      protocolVersion: 1,
      clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
      clientInfo: { name: 'agy-mobile', version: '0.1.0' },
    });

    const params = { cwd: this.cwd, mcpServers: [] };
    if (this.conversationId) {
      try {
        await this.call('session/resume', { ...params, sessionId: this.conversationId });
        this.sessionId = this.conversationId;
        return this.sessionId;
      } catch (err) {
        if (!this.child || this.cancelled) throw err; // agy itself stopped
        this.handlers.onUpdate({
          type: 'tool',
          text: 'The earlier conversation could not be resumed, so a new one was started.',
        });
      }
    }

    const created = await this.call('session/new', params);
    if (!created?.sessionId) throw new Error('agy did not return a session ID.');
    const newId: string = created.sessionId;
    this.conversationId = newId;
    this.sessionId = newId;
    this.handlers.onConversation(newId);
    return newId;
  }

  private startProcess(): void {
    if (this.disposed) throw new Error('This session was closed.');

    // npm installs agy as a .cmd shim, which Node can only start through a shell
    const isShim = /\.(cmd|bat)$/i.test(this.cliPath);
    const child = spawn(isShim ? `"${this.cliPath}"` : this.cliPath, ['acp'], {
      cwd: this.cwd,
      windowsHide: true,
      shell: isShim,
    });
    this.child = child;

    let stderr = '';
    child.stderr.on('data', (d) => {
      stderr = (stderr + d.toString()).slice(-2000);
    });
    child.stdin.on('error', () => {}); // reported through 'exit'
    readline.createInterface({ input: child.stdout }).on('line', (line) => {
      if (this.child === child) this.handleLine(line);
    });

    child.on('error', (err) => this.handleProcessEnd(child, err.message));
    child.on('exit', (code) =>
      this.handleProcessEnd(child, `agy exited with code ${code}. ${stderr.trim()}`.trim())
    );
  }

  private handleProcessEnd(child: ChildProcessWithoutNullStreams, reason: string): void {
    if (this.child !== child) return;
    this.child = null;
    this.sessionId = null; // the next prompt starts a new process and resumes
    this.permissions = [];
    const calls = [...this.calls.values()];
    this.calls.clear();
    for (const call of calls) call.reject(new Error(reason));
  }

  private killProcess(): void {
    const child = this.child;
    if (!child) return;
    if (process.platform === 'win32' && child.pid) {
      // Also stops any command the agent started
      spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
    } else {
      child.kill('SIGTERM');
    }
    this.handleProcessEnd(child, 'agy was stopped.');
  }

  private send(message: Record<string, unknown>): void {
    if (this.child?.stdin.writable) {
      this.child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n');
    }
  }

  private call(method: string, params: unknown): Promise<any> {
    return new Promise((resolve, reject) => {
      if (!this.child) return reject(new Error('agy is not running.'));
      const id = ++this.nextCallId;
      this.calls.set(id, { resolve, reject });
      this.send({ id, method, params });
    });
  }

  private handleLine(line: string): void {
    let msg: any;
    try {
      msg = JSON.parse(line);
    } catch {
      return; // not a protocol message
    }

    if (msg.method === 'session/request_permission') {
      this.handlePermissionRequest(msg);
    } else if (msg.method === 'session/update') {
      this.handleSessionUpdate(msg.params?.update);
    } else if (msg.method && msg.id !== undefined) {
      this.send({ id: msg.id, error: { code: -32601, message: 'Method not supported' } });
    } else if (msg.id !== undefined) {
      const call = this.calls.get(msg.id);
      if (!call) return;
      this.calls.delete(msg.id);
      if (msg.error) call.reject(new Error(msg.error.message || 'agy returned an error.'));
      else call.resolve(msg.result);
    }
  }

  private handlePermissionRequest(msg: any): void {
    const permission: PendingPermission = {
      id: `${this.instanceId}-${++this.nextPermissionId}`,
      rpcId: msg.id,
      title: msg.params?.toolCall?.title || msg.params?.toolCall?.name || 'Run a tool',
      options: Array.isArray(msg.params?.options) ? msg.params.options : [],
    };
    if (this.cancelled || !this.turnActive) {
      this.answer(permission, null);
      return;
    }
    this.permissions.push(permission);
    if (this.permissions.length === 1) this.handlers.onApproval(this.pendingApproval);
  }

  private handleSessionUpdate(update: any): void {
    if (!this.turnActive || !update) return;
    const text = update.content?.text;
    if (update.sessionUpdate === 'agent_message_chunk' && text) {
      this.handlers.onUpdate({ type: 'content', text });
    } else if (update.sessionUpdate === 'agent_thought_chunk' && text) {
      this.handlers.onUpdate({ type: 'thinking', text });
    } else if (update.sessionUpdate === 'tool_call') {
      this.handlers.onUpdate({
        type: 'tool',
        text: update.title || update.name || 'tool',
        toolName: update.name,
      });
    }
  }
}
