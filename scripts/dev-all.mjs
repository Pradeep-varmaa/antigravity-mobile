import { spawn, spawnSync } from 'node:child_process';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

console.log('🚀 Starting agy-mobile: Backend Server (:3003) + Web Dashboard (:3000)...\n');

const isWin = process.platform === 'win32';
const nodeCmd = process.execPath;
const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// 1. Start Server
const server = spawn(nodeCmd, ['apps/server/dist/apps/server/src/index.js'], {
  cwd: rootDir,
  stdio: ['inherit', 'pipe', 'pipe'],
});

server.stdout.on('data', (d) => {
  process.stdout.write(`\x1b[36m[server]\x1b[0m ${d.toString()}`);
});

server.stderr.on('data', (d) => {
  process.stderr.write(`\x1b[31m[server-err]\x1b[0m ${d.toString()}`);
});

// 2. Start Next.js Web. Run its JS entry with node: spawning npx.cmd without a
// shell throws EINVAL on Windows in current Node versions.
const web = spawn(nodeCmd, ['node_modules/next/dist/bin/next', 'dev', '-H', '0.0.0.0'], {
  cwd: rootDir,
  stdio: ['inherit', 'pipe', 'pipe'],
});

web.stdout.on('data', (d) => {
  process.stdout.write(`\x1b[32m[web]\x1b[0m ${d.toString()}`);
});

web.stderr.on('data', (d) => {
  process.stderr.write(`\x1b[33m[web-err]\x1b[0m ${d.toString()}`);
});

function stop(child) {
  if (!child.pid || child.exitCode !== null || child.signalCode !== null) return;
  if (isWin) {
    // Kill the whole tree: next dev runs its server in a child process
    spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
  } else {
    child.kill();
  }
}

let shuttingDown = false;
function shutdown(code) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log('\n🛑 Shutting down agy-mobile processes...');
  stop(server);
  stop(web);
  process.exit(code);
}

// If either process fails or exits, stop the other instead of running half an app
for (const [name, child] of [['server', server], ['web', web]]) {
  child.on('error', (err) => {
    console.error(`[${name}] failed to start: ${err.message}`);
    shutdown(1);
  });
  child.on('exit', (code) => {
    if (!shuttingDown) console.error(`[${name}] exited with code ${code}`);
    shutdown(code ?? 1);
  });
}

process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));
