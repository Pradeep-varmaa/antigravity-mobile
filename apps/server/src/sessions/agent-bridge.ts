import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const execFileAsync = promisify(execFile);

// Resolve language_server.exe dynamically without hardcoding username
const DEFAULT_LANGUAGE_SERVER_EXE = path.join(
  process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'),
  'Programs',
  'antigravity',
  'resources',
  'bin',
  'language_server.exe'
);

const LANGUAGE_SERVER_EXE =
  process.env.ANTIGRAVITY_LANGUAGE_SERVER || DEFAULT_LANGUAGE_SERVER_EXE;

const BRAIN_DIR = path.join(os.homedir(), '.gemini', 'antigravity', 'brain');

export interface AgentUpdate {
  type: 'thinking' | 'content' | 'tool' | 'done' | 'error';
  text: string;
  toolName?: string;
  args?: Record<string, unknown>;
}

export interface CandidateServer {
  address: string;
  token: string;
  pid?: number;
}

export class AgentBridge {
  private activeWatchers: Map<string, { interval: NodeJS.Timeout; lastByteOffset: number }> = new Map();
  private activeCandidate?: CandidateServer;

  /**
   * Check if agy CLI exists on the system
   */
  public getAgyCliPath(): string | null {
    if (process.env.AGY_EXE && fs.existsSync(process.env.AGY_EXE)) {
      return process.env.AGY_EXE;
    }

    const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
    const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');

    const candidates = [
      path.join(localAppData, 'agy', 'bin', 'agy.exe'),
      path.join(localAppData, 'Programs', 'antigravity', 'resources', 'bin', 'agy.exe'),
      path.join(appData, 'Antigravity', 'bin', 'agy.exe'),
      path.join(os.homedir(), '.gemini', 'antigravity', 'bin', 'agy.exe'),
      path.join(appData, 'npm', 'agy.cmd'),
    ];

    for (const c of candidates) {
      if (fs.existsSync(c)) {
        return c;
      }
    }

    return null;
  }

  /**
   * Check if any Antigravity CLI or Language Server is available on the system
   */
  public isAvailable(): boolean {
    return Boolean(this.getAgyCliPath()) || fs.existsSync(LANGUAGE_SERVER_EXE);
  }

  /**
   * Mask secrets such as CSRF tokens to prevent sensitive credentials from leaking
   */
  private maskSecret(text: string, token?: string): string {
    if (!text) return '';
    let masked = text;
    if (token && token.length > 3) {
      masked = masked.split(token).join('****');
    }
    masked = masked.replace(/(?:--|-)?csrf_token[=\s]+["']?([^\s"']+)["']?/gi, '--csrf_token=****');
    masked = masked.replace(/(ANTIGRAVITY_CSRF_TOKEN[=\s:]+)([^\s"',}]+)/gi, '$1****');
    return masked;
  }

  /**
   * Discover all running language_server instances, CSRF tokens, and listening ports (Fallback)
   */
  public async findAllServerCandidates(): Promise<CandidateServer[]> {
    const candidates: CandidateServer[] = [];
    const seen = new Set<string>();

    const addCandidate = (address: string, token: string, pid?: number) => {
      if (!address || !token) return;
      const key = `${address}#${token}`;
      if (!seen.has(key)) {
        seen.add(key);
        candidates.push({ address, token, pid });
      }
    };

    // 1. Check process environment (e.g. launched from Antigravity Integrated Terminal)
    if (process.env.ANTIGRAVITY_LS_ADDRESS && process.env.ANTIGRAVITY_CSRF_TOKEN) {
      addCandidate(process.env.ANTIGRAVITY_LS_ADDRESS, process.env.ANTIGRAVITY_CSRF_TOKEN);
    }

    // 2. Dynamic discovery via PowerShell on Windows
    if (process.platform === 'win32') {
      try {
        const psCmd =
          `try { Get-CimInstance Win32_Process -Filter "Name like 'language_server%'" | Select-Object ProcessId, CommandLine | ConvertTo-Json -Compress } catch { Get-WmiObject Win32_Process -Filter "Name like 'language_server%'" | Select-Object ProcessId, CommandLine | ConvertTo-Json -Compress }`;
        const { stdout } = await execFileAsync('powershell.exe', ['-NoProfile', '-Command', psCmd], {
          timeout: 8000,
        });

        if (stdout && stdout.trim()) {
          const procs: any[] = [].concat(JSON.parse(stdout));
          for (const p of procs) {
            const cmd = p?.CommandLine || '';
            const m = cmd.match(/(?:--|-)?csrf_token[=\s]+["']?([a-zA-Z0-9_-]+)["']?/i);
            if (!m) continue;
            const token = m[1];

            // Parse extension_server_port if present
            const extMatch = cmd.match(/(?:--|-)?extension_server_port[=\s]+["']?(\d+)["']?/i);
            if (extMatch && extMatch[1] && extMatch[1] !== '0') {
              const extPort = parseInt(extMatch[1], 10);
              addCandidate(`127.0.0.1:${extPort}`, token, p.ProcessId);
              addCandidate(`127.0.0.1:${extPort + 1}`, token, p.ProcessId);
            }

            // Query listening ports for this process
            try {
              const portCmd = `(Get-NetTCPConnection -State Listen -OwningProcess ${p.ProcessId} -ErrorAction SilentlyContinue).LocalPort | ConvertTo-Json -Compress`;
              const portRes = await execFileAsync('powershell.exe', ['-NoProfile', '-Command', portCmd], {
                timeout: 4000,
              });
              if (portRes.stdout && portRes.stdout.trim()) {
                const ports: any[] = [].concat(JSON.parse(portRes.stdout));
                for (const port of ports) {
                  if (typeof port === 'number' && port > 0) {
                    addCandidate(`127.0.0.1:${port}`, token, p.ProcessId);
                  }
                }
              }
            } catch {}

            // Always try standard daemon ports with discovered token
            addCandidate('127.0.0.1:57031', token, p.ProcessId);
            addCandidate('localhost:57031', token, p.ProcessId);
          }
        }
      } catch (err: any) {
        console.warn('[AGENT BRIDGE] Process inspection warning:', this.maskSecret(err.message));
      }
    }

    return candidates;
  }

  /**
   * Execute new-conversation using execFile with an args array and candidate credentials (Fallback)
   */
  private async executeNewConversation(
    cand: CandidateServer,
    title: string,
    prompt: string
  ): Promise<string> {
    return new Promise((resolve, reject) => {
      const childEnv = {
        ...process.env,
        ANTIGRAVITY_LS_ADDRESS: cand.address,
        ANTIGRAVITY_CSRF_TOKEN: cand.token,
      };

      const args = ['agentapi', 'new-conversation', `--title=${title}`, prompt];

      execFile(
        LANGUAGE_SERVER_EXE,
        args,
        { env: childEnv, windowsHide: true, timeout: 30000 },
        (err, stdout, stderr) => {
          if (err) {
            let errorMsg = stderr ? stderr.trim() : err.message;
            try {
              const parsed = JSON.parse(stdout);
              if (parsed.error) {
                errorMsg = parsed.error;
              }
            } catch {}

            const maskedError = this.maskSecret(errorMsg, cand.token);
            const exitCode = (err as any).code ?? 'non-zero';
            console.error(
              `[AGENT BRIDGE] Candidate (${cand.address}) failed (code ${exitCode}): ${maskedError}`
            );
            return reject(new Error(maskedError));
          }

          try {
            const res = JSON.parse(stdout);
            const conversationId = res?.response?.newConversation?.conversationId;
            if (!conversationId) {
              return reject(new Error('No conversationId returned by agentapi'));
            }
            console.log(
              `\x1b[32m🤖 [AGENT BRIDGE]\x1b[0m Authenticated on ${cand.address}! Conversation initialized: ${conversationId}`
            );
            resolve(conversationId);
          } catch (e: any) {
            reject(new Error(`Failed to parse agentapi response: ${e.message}`));
          }
        }
      );
    });
  }

  /**
   * Start a conversation through language_server.exe. Used only when the agy CLI is not
   * installed (see AcpAgent); this path cannot relay approvals or stop a turn.
   */
  public async startConversation(
    title: string,
    prompt: string,
    onUpdate: (update: AgentUpdate) => void
  ): Promise<string> {
    if (!fs.existsSync(LANGUAGE_SERVER_EXE)) {
      throw new Error('Antigravity CLI (agy) or Language Server not found on system.');
    }

    console.log(`\x1b[35m🤖 [AGENT BRIDGE]\x1b[0m Starting conversation: "${prompt.slice(0, 50)}..."`);
    const cleanTitle = (title || 'MobileSession').replace(/[^a-zA-Z0-9_-]/g, '_');

    const candidates = await this.findAllServerCandidates();
    if (candidates.length === 0) {
      throw new Error(
        'No Antigravity language server process found. Please ensure the Antigravity Desktop IDE is open on this PC.'
      );
    }

    let lastError = '';
    for (const cand of candidates) {
      try {
        const conversationId = await this.executeNewConversation(cand, cleanTitle, prompt);
        this.activeCandidate = cand;

        // Start watching live transcript on disk
        this.watchTranscript(conversationId, onUpdate);
        return conversationId;
      } catch (err: any) {
        lastError = err.message;
        const isAuthOrConnError =
          /Unauthenticated|missing CSRF token|connection|connectex|refused|Unavailable/i.test(err.message);
        if (!isAuthOrConnError) {
          throw err;
        }
      }
    }

    throw new Error(
      `No working Antigravity language server found. Is the Antigravity Desktop IDE open on your PC? (Last attempt failed: ${lastError})`
    );
  }

  /**
   * Send a follow-up message to an existing conversation
   */
  public async sendMessage(
    conversationId: string,
    prompt: string,
    onUpdate: (update: AgentUpdate) => void
  ): Promise<void> {
    console.log(`\x1b[35m🤖 [AGENT BRIDGE]\x1b[0m Sending message to ${conversationId}: "${prompt.slice(0, 50)}..."`);
    this.watchTranscript(conversationId, onUpdate);

    const candidates = this.activeCandidate
      ? [this.activeCandidate, ...(await this.findAllServerCandidates())]
      : await this.findAllServerCandidates();

    if (candidates.length === 0) {
      throw new Error(
        'No Antigravity language server process found. Please ensure the Antigravity Desktop IDE is running.'
      );
    }

    let lastError = '';
    for (const cand of candidates) {
      try {
        await new Promise<void>((resolve, reject) => {
          const childEnv = {
            ...process.env,
            ANTIGRAVITY_LS_ADDRESS: cand.address,
            ANTIGRAVITY_CSRF_TOKEN: cand.token,
          };

          const args = ['agentapi', 'send-message', conversationId, prompt];

          execFile(
            LANGUAGE_SERVER_EXE,
            args,
            { env: childEnv, windowsHide: true, timeout: 30000 },
            (err, stdout, stderr) => {
              if (err) {
                let errorMsg = stderr ? stderr.trim() : err.message;
                try {
                  const parsed = JSON.parse(stdout);
                  if (parsed.error) {
                    errorMsg = parsed.error;
                  }
                } catch {}
                const maskedError = this.maskSecret(errorMsg, cand.token);
                return reject(new Error(maskedError));
              }
              this.activeCandidate = cand;
              resolve();
            }
          );
        });
        return;
      } catch (err: any) {
        lastError = err.message;
        const isAuthOrConnError =
          /Unauthenticated|missing CSRF token|connection|connectex|refused|Unavailable/i.test(err.message);
        if (!isAuthOrConnError) {
          throw err;
        }
      }
    }

    throw new Error(
      `Failed to send message to Antigravity Language Server: ${lastError}`
    );
  }

  /**
   * Watch transcript.jsonl for new steps from the Antigravity agent in real-time (Fallback)
   */
  private watchTranscript(conversationId: string, onUpdate: (update: AgentUpdate) => void): void {
    this.stopWatching(conversationId);

    const logPath = path.join(BRAIN_DIR, conversationId, '.system_generated', 'logs', 'transcript.jsonl');
    let lastProcessedIndex = 0;
    let pollCount = 0;
    const maxPolls = 120;

    const interval = setInterval(() => {
      pollCount++;
      if (!fs.existsSync(logPath)) {
        if (pollCount > maxPolls) this.stopWatching(conversationId);
        return;
      }

      try {
        const content = fs.readFileSync(logPath, 'utf-8');
        const lines = content.trim().split('\n').filter(Boolean);

        for (let i = lastProcessedIndex; i < lines.length; i++) {
          try {
            const step = JSON.parse(lines[i]);
            lastProcessedIndex = i + 1;

            if (step.type === 'PLANNER_RESPONSE') {
              if (step.thinking && !step.content) {
                onUpdate({
                  type: 'thinking',
                  text: step.thinking,
                });
              }
              if (step.content) {
                onUpdate({
                  type: 'content',
                  text: step.content,
                });
              }
              if (step.tool_calls && Array.isArray(step.tool_calls)) {
                for (const tc of step.tool_calls) {
                  onUpdate({
                    type: 'tool',
                    text: `Executing ${tc.name}...`,
                    toolName: tc.name,
                    args: tc.args,
                  });
                }
              }
            } else if (step.type === 'GENERIC' && step.content) {
              onUpdate({
                type: 'content',
                text: step.content,
              });
            }
          } catch {}
        }

        if (lines.length > 0) {
          try {
            const lastStep = JSON.parse(lines[lines.length - 1]);
            if (lastStep.type === 'PLANNER_RESPONSE' && lastStep.status === 'DONE' && lastStep.content) {
              onUpdate({ type: 'done', text: 'Agent response completed.' });
              this.stopWatching(conversationId);
            }
          } catch {}
        }

        if (pollCount > maxPolls) {
          this.stopWatching(conversationId);
        }
      } catch {}
    }, 500);

    this.activeWatchers.set(conversationId, { interval, lastByteOffset: 0 });
  }

  public stopWatching(conversationId: string): void {
    const watcher = this.activeWatchers.get(conversationId);
    if (watcher) {
      clearInterval(watcher.interval);
      this.activeWatchers.delete(conversationId);
    }
  }
}
