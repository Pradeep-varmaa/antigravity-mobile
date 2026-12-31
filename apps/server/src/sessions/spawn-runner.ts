import { execFile, spawn, ChildProcess } from 'node:child_process';
import path from 'node:path';
import os from 'node:os';
import { IRunner, RunnerOptions } from './runner';

export class SpawnRunner implements IRunner {
  public readonly id: string;
  private process: ChildProcess | null = null;
  private _isRunning: boolean = false;
  private dataCallbacks: ((chunk: string) => void)[] = [];
  private exitCallbacks: ((code: number, signal?: string) => void)[] = [];

  constructor(id: string) {
    this.id = id;
  }

  public get isRunning(): boolean {
    return this._isRunning;
  }

  public spawn(options: RunnerOptions): void {
    const isWindows = process.platform === 'win32';
    const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
    const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');

    // Augment PATH with Antigravity agy CLI, npm, and user binaries
    const extraPaths = isWindows
      ? [
          path.join(localAppData, 'agy', 'bin'),
          path.join(os.homedir(), '.gemini', 'antigravity', 'bin'),
          path.join(localAppData, 'Programs', 'antigravity', 'resources', 'bin'),
          path.join(appData, 'Antigravity', 'bin'),
          path.join(appData, 'npm'),
        ]
      : [
          path.join(os.homedir(), '.gemini', 'antigravity', 'bin'),
          '/usr/local/bin',
          '/usr/bin',
        ];

    const existingPath = process.env.PATH || '';
    const augmentedPath = extraPaths.length > 0 ? `${extraPaths.join(';')};${existingPath}` : existingPath;

    const env = {
      ...process.env,
      ...options.env,
      PATH: augmentedPath,
      FORCE_COLOR: '1',
      TERM: 'xterm-256color',
      COLUMNS: String(options.cols || 80),
      LINES: String(options.rows || 24),
    };

    let command = options.command;
    let args = options.args || [];

    if (isWindows) {
      // By default on Windows, launch an interactive cmd session that stays open and executes line-by-line
      if (!command || command === 'agy' || command === 'cmd' || command === 'cmd.exe') {
        command = process.env.ComSpec || 'cmd.exe';
        args = ['/Q', '/K'];
      } else if (command === 'powershell' || command === 'powershell.exe') {
        command = 'powershell.exe';
        args = ['-NoLogo', '-NoExit', '-ExecutionPolicy', 'Bypass'];
      } else if (!command.endsWith('.exe') && !command.endsWith('.cmd') && !command.endsWith('.bat')) {
        args = ['/Q', '/K', command, ...args];
        command = process.env.ComSpec || 'cmd.exe';
      }
    } else {
      if (!command || command === 'agy' || command === 'bash' || command === 'sh') {
        command = process.env.SHELL || '/bin/bash';
        args = ['-i'];
      }
    }

    try {
      this.process = spawn(command, args, {
        cwd: options.cwd,
        env,
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true,
      });

      this._isRunning = true;

      // Welcome banner
      const banner = [
        `\r\n\x1b[36m============================================================\x1b[0m`,
        `🤖 \x1b[1m\x1b[32magy-mobile Terminal Connected\x1b[0m`,
        `📁 Project: \x1b[33m${options.cwd}\x1b[0m`,
        `🐚 Shell: \x1b[35m${command} ${args.join(' ')}\x1b[0m`,
        `💡 Type any prompt or command below to execute on your PC!`,
        `\x1b[36m============================================================\x1b[0m\r\n\r\n`,
      ].join('\r\n');

      setTimeout(() => {
        this.emitData(banner);
      }, 50);

      this.process.stdout?.on('data', (chunk: Buffer) => {
        const text = chunk.toString('utf-8');
        this.emitData(text);
      });

      this.process.stderr?.on('data', (chunk: Buffer) => {
        const text = chunk.toString('utf-8');
        this.emitData(text);
      });

      this.process.on('close', (code, signal) => {
        this._isRunning = false;
        this.emitExit(code ?? 0, signal ?? undefined);
      });

      this.process.on('error', (err) => {
        this.emitData(`\r\n\x1b[31m[Runner Error]: ${err.message}\x1b[0m\r\n`);
        this._isRunning = false;
        this.emitExit(1);
      });
    } catch (err: unknown) {
      const error = err as Error;
      this.emitData(`\r\n\x1b[31m[Failed to launch]: ${error.message}\x1b[0m\r\n`);
      this._isRunning = false;
      this.emitExit(1);
    }
  }

  public write(data: string): void {
    if (this.process?.stdin?.writable) {
      this.process.stdin.write(data);
    }
  }

  public resize(_cols: number, _rows: number): void {
    // Handled gracefully
  }

  /**
   * Without a terminal, a Ctrl+C character is just text to the shell, so stop the
   * processes the shell started instead.
   */
  public interrupt(): void {
    const pid = this.process?.pid;
    if (!pid || !this._isRunning) return;
    this.emitData('^C\r\n');

    if (process.platform !== 'win32') {
      execFile('pkill', ['-INT', '-P', String(pid)], () => {});
      return;
    }
    // Windows reuses process IDs, so skip "children" older than the shell itself
    const script =
      `$s = Get-CimInstance Win32_Process -Filter "ProcessId=${pid}"; ` +
      `Get-CimInstance Win32_Process -Filter "ParentProcessId=${pid}" | ` +
      `Where-Object { $_.Name -ne 'conhost.exe' -and $_.CreationDate -ge $s.CreationDate } | ` +
      `ForEach-Object { taskkill /pid $_.ProcessId /T /F }`;
    execFile('powershell.exe', ['-NoProfile', '-Command', script], { windowsHide: true }, (err) => {
      if (err) console.warn('[Runner] Could not stop the command:', err.message.split('\n')[0]);
    });
  }

  public kill(signal?: string): void {
    if (!this.process || !this._isRunning) return;

    if (process.platform === 'win32' && this.process.pid) {
      try {
        spawn('taskkill', ['/pid', String(this.process.pid), '/T', '/F']);
      } catch {
        this.process.kill('SIGTERM');
      }
    } else {
      this.process.kill((signal as NodeJS.Signals) || 'SIGINT');
    }
    this._isRunning = false;
  }

  public onData(callback: (chunk: string) => void): void {
    this.dataCallbacks.push(callback);
  }

  public onExit(callback: (code: number, signal?: string) => void): void {
    this.exitCallbacks.push(callback);
  }

  private emitData(chunk: string): void {
    for (const cb of this.dataCallbacks) {
      cb(chunk);
    }
  }

  private emitExit(code: number, signal?: string): void {
    for (const cb of this.exitCallbacks) {
      cb(code, signal);
    }
  }
}
