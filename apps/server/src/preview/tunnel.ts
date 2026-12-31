import { spawn, ChildProcess } from 'node:child_process';
import os from 'node:os';

export interface TunnelInfo {
  port: number;
  url: string;
  provider: 'cloudflare' | 'localtunnel' | 'ssh' | 'lan';
  createdAt: number;
}

export class PreviewTunnelManager {
  private activeTunnels: Map<number, { process?: ChildProcess; info: TunnelInfo }> = new Map();
  private lanIp: string;

  constructor() {
    this.lanIp = this.detectLanIp();
  }

  private detectLanIp(): string {
    const interfaces = os.networkInterfaces();
    for (const name of Object.keys(interfaces)) {
      for (const iface of interfaces[name] || []) {
        if (iface.family === 'IPv4' && !iface.internal) {
          return iface.address;
        }
      }
    }
    return '127.0.0.1';
  }

  /**
   * Returns a preview URL reachable only on the local network. Exposes nothing publicly.
   */
  public getLanPreview(port: number): TunnelInfo {
    return {
      port,
      url: `http://${this.lanIp}:${port}`,
      provider: 'lan',
      createdAt: Date.now(),
    };
  }

  /**
   * Starts a PUBLIC tunnel for the given local port, falling back to the LAN URL.
   * Anyone with the URL can reach the port, so only call this on explicit opt-in.
   */
  public async startTunnel(port: number): Promise<TunnelInfo> {
    const existing = this.activeTunnels.get(port);
    if (existing) {
      return existing.info;
    }

    console.log(`\x1b[34m🌐 [PREVIEW TUNNEL]\x1b[0m Starting tunnel for local port ${port}...`);

    // 1. Attempt Cloudflare Quick Tunnel (cloudflared tunnel --url http://localhost:<port>)
    try {
      const cfInfo = await this.tryCloudflare(port);
      if (cfInfo) {
        console.log(`\x1b[32m✅ [PREVIEW TUNNEL]\x1b[0m Cloudflare tunnel established: ${cfInfo.url}`);
        return cfInfo;
      }
    } catch {
      // Ignore and try next provider
    }

    // 2. Attempt SSH Remote Port Forwarding (e.g. localhost.run or pinggy)
    try {
      const sshInfo = await this.trySshTunnel(port);
      if (sshInfo) {
        console.log(`\x1b[32m✅ [PREVIEW TUNNEL]\x1b[0m SSH tunnel established: ${sshInfo.url}`);
        return sshInfo;
      }
    } catch {
      // Ignore and try LAN fallback
    }

    // 3. Fallback: Direct LAN preview URL
    const lanInfo = this.getLanPreview(port);
    console.log(`\x1b[33mℹ️  [PREVIEW TUNNEL]\x1b[0m Using direct LAN preview: ${lanInfo.url}`);
    this.activeTunnels.set(port, { info: lanInfo });
    return lanInfo;
  }

  private tryCloudflare(port: number): Promise<TunnelInfo | null> {
    return new Promise((resolve) => {
      let resolved = false;
      let proc: ChildProcess;
      try {
        proc = spawn('cloudflared', ['tunnel', '--url', `http://localhost:${port}`], {
          stdio: ['ignore', 'pipe', 'pipe'],
          windowsHide: true,
        });
      } catch {
        return resolve(null);
      }

      proc.on('error', () => {
        if (!resolved) {
          resolved = true;
          resolve(null);
        }
      });

      const handleOutput = (data: Buffer) => {
        const text = data.toString();
        // Cloudflare output contains: https://*.trycloudflare.com
        const match = text.match(/https:\/\/[a-zA-Z0-9-]+\.trycloudflare\.com/);
        if (match && !resolved) {
          resolved = true;
          const info: TunnelInfo = {
            port,
            url: match[0],
            provider: 'cloudflare',
            createdAt: Date.now(),
          };
          this.activeTunnels.set(port, { process: proc, info });
          resolve(info);
        }
      };

      proc.stdout?.on('data', handleOutput);
      proc.stderr?.on('data', handleOutput);

      // Timeout after 6 seconds if not ready
      setTimeout(() => {
        if (!resolved) {
          resolved = true;
          try {
            proc.kill();
          } catch {}
          resolve(null);
        }
      }, 6000);
    });
  }

  private trySshTunnel(port: number): Promise<TunnelInfo | null> {
    return new Promise((resolve) => {
      let resolved = false;
      let proc: ChildProcess;
      try {
        proc = spawn(
          'ssh',
          [
            '-o',
            'StrictHostKeyChecking=no',
            '-o',
            'ServerAliveInterval=30',
            '-R',
            `80:localhost:${port}`,
            'nokey@localhost.run',
          ],
          {
            stdio: ['ignore', 'pipe', 'pipe'],
            windowsHide: true,
          }
        );
      } catch {
        return resolve(null);
      }

      proc.on('error', () => {
        if (!resolved) {
          resolved = true;
          resolve(null);
        }
      });

      const handleOutput = (data: Buffer) => {
        const text = data.toString();
        const match = text.match(/https:\/\/[a-zA-Z0-9-]+\.lhr\.life/);
        if (match && !resolved) {
          resolved = true;
          const info: TunnelInfo = {
            port,
            url: match[0],
            provider: 'ssh',
            createdAt: Date.now(),
          };
          this.activeTunnels.set(port, { process: proc, info });
          resolve(info);
        }
      };

      proc.stdout?.on('data', handleOutput);
      proc.stderr?.on('data', handleOutput);

      // Timeout after 6 seconds
      setTimeout(() => {
        if (!resolved) {
          resolved = true;
          try {
            proc.kill();
          } catch {}
          resolve(null);
        }
      }, 6000);
    });
  }

  public stopTunnel(port: number): void {
    const tunnel = this.activeTunnels.get(port);
    if (tunnel) {
      if (tunnel.process) {
        try {
          tunnel.process.kill();
        } catch {}
      }
      this.activeTunnels.delete(port);
      console.log(`🛑 [PREVIEW TUNNEL] Stopped tunnel for port ${port}`);
    }
  }

  public stopAll(): void {
    for (const [port, item] of this.activeTunnels.entries()) {
      if (item.process) {
        try {
          item.process.kill();
        } catch {}
      }
    }
    this.activeTunnels.clear();
  }
}
