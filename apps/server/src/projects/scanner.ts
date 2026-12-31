import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { ProjectSummary } from '../../../../packages/protocol/src';

export class ProjectScanner {
  private scanRoots: string[];
  private cache: Map<string, ProjectSummary> = new Map();
  private lastScanTime: number = 0;
  private ttlMs: number = 10_000; // 10 second cache

  constructor(customRoots?: string[]) {
    this.scanRoots = customRoots || this.getDefaultRoots();
  }

  private getDefaultRoots(): string[] {
    const homedir = os.homedir();
    const roots = [
      path.join(homedir, 'Desktop'),
      path.join(homedir, 'Projects'),
      path.join(homedir, 'Documents', 'Projects'),
      process.cwd(),
    ];

    // Filter to existing directories
    return [...new Set(roots.filter((r) => fs.existsSync(r)))];
  }

  public setRoots(roots: string[]): void {
    this.scanRoots = roots.filter((r) => fs.existsSync(r));
    this.cache.clear();
  }

  public async scan(forceRefresh: boolean = false): Promise<ProjectSummary[]> {
    const now = Date.now();
    if (!forceRefresh && this.cache.size > 0 && now - this.lastScanTime < this.ttlMs) {
      return Array.from(this.cache.values());
    }

    const discovered: ProjectSummary[] = [];
    const seenPaths = new Set<string>();

    for (const root of this.scanRoots) {
      this.scanDirectory(root, 0, 2, discovered, seenPaths);
    }

    // Sort by last modified descending
    discovered.sort((a, b) => b.lastModified - a.lastModified);

    this.cache.clear();
    for (const proj of discovered) {
      this.cache.set(proj.id, proj);
    }
    this.lastScanTime = now;

    return discovered;
  }

  private scanDirectory(
    dir: string,
    currentDepth: number,
    maxDepth: number,
    out: ProjectSummary[],
    seen: Set<string>
  ): void {
    if (currentDepth > maxDepth || seen.has(dir)) return;
    seen.add(dir);

    try {
      const isProject = this.checkIsProject(dir);
      if (isProject) {
        const summary = this.extractProjectSummary(dir);
        if (summary) {
          out.push(summary);
          // Do not descend further into an identified project root
          return;
        }
      }

      // If not a project, scan subdirectories
      const entries = fs.readdirSync(dir, { withFileTypes: true });
      for (const entry of entries) {
        if (!entry.isDirectory()) continue;
        const name = entry.name;
        if (
          name.startsWith('.') ||
          name === 'node_modules' ||
          name === 'dist' ||
          name === 'build' ||
          name === 'target' ||
          name === 'venv' ||
          name === '__pycache__'
        ) {
          continue;
        }

        const subDir = path.join(dir, name);
        this.scanDirectory(subDir, currentDepth + 1, maxDepth, out, seen);
      }
    } catch {
      // Ignore permission or read errors
    }
  }

  private checkIsProject(dir: string): boolean {
    const markers = [
      'package.json',
      '.git',
      'Cargo.toml',
      'pyproject.toml',
      'requirements.txt',
      'go.mod',
      'pom.xml',
    ];

    for (const marker of markers) {
      if (fs.existsSync(path.join(dir, marker))) {
        return true;
      }
    }
    return false;
  }

  private extractProjectSummary(dir: string): ProjectSummary | null {
    try {
      const id = crypto.createHash('md5').update(path.resolve(dir)).digest('hex').slice(0, 12);
      const name = path.basename(dir);
      const stat = fs.statSync(dir);

      let framework = 'General';
      let devPort = 3000;

      // Inspect package.json
      const pkgPath = path.join(dir, 'package.json');
      if (fs.existsSync(pkgPath)) {
        try {
          const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf-8'));
          const deps = { ...pkg.dependencies, ...pkg.devDependencies };

          if (deps['next']) framework = 'Next.js';
          else if (deps['@remix-run/react']) framework = 'Remix';
          else if (deps['astro']) framework = 'Astro';
          else if (deps['nuxt']) framework = 'Nuxt';
          else if (deps['vite']) framework = 'Vite';
          else if (deps['react']) framework = 'React';
          else if (deps['vue']) framework = 'Vue';
          else if (deps['express'] || deps['fastify']) framework = 'Node Backend';
          else framework = 'Node.js';

          // Try to deduce dev port from scripts
          const scripts = JSON.stringify(pkg.scripts || {});
          const portMatch = scripts.match(/(?:-p|--port|PORT=)\s*(\d{4,5})/);
          if (portMatch) {
            devPort = parseInt(portMatch[1], 10);
          }
        } catch {
          // ignore json parse error
        }
      } else if (fs.existsSync(path.join(dir, 'Cargo.toml'))) {
        framework = 'Rust';
        devPort = 8080;
      } else if (
        fs.existsSync(path.join(dir, 'pyproject.toml')) ||
        fs.existsSync(path.join(dir, 'requirements.txt'))
      ) {
        framework = 'Python';
        devPort = 8000;
      } else if (fs.existsSync(path.join(dir, 'go.mod'))) {
        framework = 'Go';
        devPort = 8080;
      }

      // Check git branch
      const gitBranch = this.getGitBranch(dir);

      return {
        id,
        name,
        path: path.resolve(dir),
        framework,
        gitBranch,
        hasGitChanges: false,
        devPort,
        lastModified: stat.mtimeMs,
        activeSessions: 0,
      };
    } catch {
      return null;
    }
  }

  private getGitBranch(dir: string): string | undefined {
    try {
      const headFile = path.join(dir, '.git', 'HEAD');
      if (fs.existsSync(headFile)) {
        const content = fs.readFileSync(headFile, 'utf-8').trim();
        if (content.startsWith('ref: refs/heads/')) {
          return content.replace('ref: refs/heads/', '');
        }
        return content.slice(0, 7); // detached commit sha
      }
    } catch {
      // ignore
    }
    return undefined;
  }
}

/**
 * Filesystem boundary guard: prevents remote mobile users from traversing into
 * system root directories, system32, /etc, or outside user workspace roots.
 */
export function isPathAllowed(targetPath: string): boolean {
  try {
    const resolved = path.resolve(targetPath);
    const normalized = resolved.toLowerCase();

    // Deny OS system directories
    const forbiddenPatterns = [
      /^[a-z]:\\windows/i,
      /^[a-z]:\\program files/i,
      /^[a-z]:\\program files \(x86\)/i,
      /^[a-z]:\\recovery/i,
      /^\/etc/i,
      /^\/usr/i,
      /^\/var/i,
      /^\/bin/i,
      /^\/sbin/i,
      /^\/sys/i,
      /^\/proc/i,
      /^\/dev/i,
    ];

    for (const pattern of forbiddenPatterns) {
      if (pattern.test(normalized)) {
        return false;
      }
    }

    // Must reside within the user home directory or current workspace
    const homedir = os.homedir().toLowerCase();
    const cwd = process.cwd().toLowerCase();
    return normalized.startsWith(homedir) || normalized.startsWith(cwd);
  } catch {
    return false;
  }
}
