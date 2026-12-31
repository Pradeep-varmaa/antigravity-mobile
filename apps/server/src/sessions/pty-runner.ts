import { IRunner, RunnerOptions } from './runner';

// Optional interface matching node-pty IPty
interface IPtyProcess {
  pid: number;
  onData(cb: (data: string) => void): { dispose: () => void };
  onExit(cb: (e: { exitCode: number; signal?: number }) => void): { dispose: () => void };
  write(data: string): void;
  resize(cols: number, rows: number): void;
  kill(signal?: string): void;
}

export class PtyRunner implements IRunner {
  public readonly id: string;
  private ptyProcess: IPtyProcess | null = null;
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
    try {
      // Lazy-require node-pty
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const pty = require('node-pty');
      const isWindows = process.platform === 'win32';
      const shell = isWindows ? 'powershell.exe' : (process.env.SHELL || 'bash');
      
      const args = options.args && options.args.length > 0 
        ? [options.command, ...options.args]
        : ['-Command', options.command];

      this.ptyProcess = pty.spawn(shell, args, {
        name: 'xterm-256color',
        cols: options.cols || 80,
        rows: options.rows || 24,
        cwd: options.cwd,
        env: {
          ...process.env,
          ...options.env,
          TERM: 'xterm-256color',
          FORCE_COLOR: '1',
        },
      });

      this._isRunning = true;

      this.ptyProcess?.onData((data: string) => {
        this.emitData(data);
      });

      this.ptyProcess?.onExit((e: { exitCode: number; signal?: number }) => {
        this._isRunning = false;
        this.emitExit(e.exitCode, e.signal ? String(e.signal) : undefined);
      });
    } catch (err: unknown) {
      const error = err as Error;
      this.emitData(`\r\n[node-pty unavailable]: ${error.message}\r\n`);
      this._isRunning = false;
      this.emitExit(1);
    }
  }

  public write(data: string): void {
    if (this._isRunning && this.ptyProcess) {
      this.ptyProcess.write(data);
    }
  }

  public resize(cols: number, rows: number): void {
    if (this._isRunning && this.ptyProcess) {
      try {
        this.ptyProcess.resize(cols, rows);
      } catch {
        // Ignored
      }
    }
  }

  public interrupt(): void {
    this.write('\x03');
  }

  public kill(signal?: string): void {
    if (this._isRunning && this.ptyProcess) {
      try {
        this.ptyProcess.kill(signal);
      } catch {
        // Ignored
      }
      this._isRunning = false;
    }
  }

  public onData(callback: (chunk: string) => void): void {
    this.dataCallbacks.push(callback);
  }

  public onExit(callback: (code: number, signal?: string) => void): void {
    this.exitCallbacks.push(callback);
  }

  private emitData(chunk: string): void {
    for (const cb of this.dataCallbacks) cb(chunk);
  }

  private emitExit(code: number, signal?: string): void {
    for (const cb of this.exitCallbacks) cb(code, signal);
  }
}
