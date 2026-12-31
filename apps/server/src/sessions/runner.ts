export interface RunnerOptions {
  cwd: string;
  command: string;
  args?: string[];
  env?: Record<string, string>;
  cols?: number;
  rows?: number;
}

export interface IRunner {
  readonly id: string;
  readonly isRunning: boolean;

  spawn(options: RunnerOptions): void;
  write(data: string): void;
  resize(cols: number, rows: number): void;
  /** Stops the command in the foreground but keeps the shell open. */
  interrupt(): void;
  kill(signal?: string): void;

  onData(callback: (chunk: string) => void): void;
  onExit(callback: (code: number, signal?: string) => void): void;
}
