import { IRunner } from './runner';
import { PtyRunner } from './pty-runner';
import { SpawnRunner } from './spawn-runner';

let ptyAvailable: boolean | null = null;

export function isPtyAvailable(): boolean {
  if (ptyAvailable !== null) return ptyAvailable;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    require('node-pty');
    ptyAvailable = true;
  } catch {
    ptyAvailable = false;
  }
  return ptyAvailable;
}

export function createRunner(id: string, forceSpawn: boolean = false): IRunner {
  if (!forceSpawn && isPtyAvailable()) {
    return new PtyRunner(id);
  }
  return new SpawnRunner(id);
}
