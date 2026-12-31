import { execFile } from 'node:child_process';

// Read-only view of a project's uncommitted git changes.

export interface ChangedFile {
  path: string;
  status: 'added' | 'modified' | 'deleted' | 'untracked' | 'conflicted';
  additions?: number;
  deletions?: number;
}

export interface ProjectChanges {
  isRepo: boolean;
  branch?: string;
  files: ChangedFile[];
  truncated: boolean;
}

const MAX_FILES = 500;
const MAX_DIFF_CHARS = 200_000;
const EMPTY_TREE = '4b825dc642cb6eb9a060e54bf8d69288fbee4904';

function git(cwd: string, args: string[], okCodes: number[] = [0]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      'git',
      // Literal paths, and no helper programs configured by the repository
      ['--literal-pathspecs', '--no-optional-locks', '-c', 'core.fsmonitor=false', ...args],
      { cwd, windowsHide: true, timeout: 15_000, maxBuffer: 20 * 1024 * 1024 },
      (err, stdout, stderr) => {
        if (!err || okCodes.includes(err.code as unknown as number)) return resolve(stdout);
        reject(new Error(stderr.trim().split('\n')[0] || err.message));
      }
    );
  });
}

async function openRepo(cwd: string): Promise<{ root: string; base: string } | null> {
  let root: string;
  try {
    root = (await git(cwd, ['rev-parse', '--show-toplevel'])).trim();
  } catch (err) {
    if (/not a git repository/i.test((err as Error).message)) return null;
    throw err;
  }
  // Before the first commit there is no HEAD to compare with
  const base = await git(cwd, ['rev-parse', '--verify', 'HEAD']).then(() => 'HEAD', () => EMPTY_TREE);
  return { root, base };
}

function toStatus(code: string): ChangedFile['status'] {
  if (code === '??') return 'untracked';
  if (code.includes('U') || code === 'AA' || code === 'DD') return 'conflicted';
  if (code.includes('D')) return 'deleted';
  if (code.includes('A')) return 'added';
  return 'modified';
}

export async function getProjectChanges(cwd: string): Promise<ProjectChanges> {
  const repo = await openRepo(cwd);
  if (!repo) return { isRepo: false, files: [], truncated: false };

  const [status, numstat, branch] = await Promise.all([
    git(cwd, ['status', '--porcelain=v1', '-z', '--no-renames', '--untracked-files=all', '--', '.']),
    git(cwd, ['diff', repo.base, '--numstat', '-z', '--no-renames', '--no-ext-diff', '--no-textconv', '--', '.']),
    git(cwd, ['branch', '--show-current']),
  ]);

  const counts = new Map<string, [number, number]>();
  for (const entry of numstat.split('\0')) {
    const match = entry.match(/^(\d+)\t(\d+)\t([\s\S]+)$/); // binary files have no counts
    if (match) counts.set(match[3], [Number(match[1]), Number(match[2])]);
  }

  // Paths from both commands are relative to the repository root
  const entries = status.split('\0').filter(Boolean);
  const files = entries.slice(0, MAX_FILES).map((entry): ChangedFile => {
    const path = entry.slice(3);
    const count = counts.get(path);
    return {
      path,
      status: toStatus(entry.slice(0, 2)),
      ...(count ? { additions: count[0], deletions: count[1] } : {}),
    };
  });
  return {
    isRepo: true,
    branch: branch.trim() || undefined,
    files,
    truncated: entries.length > MAX_FILES,
  };
}

/** Diff of one changed file, or null if that path is not in the change list. */
export async function getFileDiff(
  cwd: string,
  path: string
): Promise<{ diff: string; truncated: boolean } | null> {
  const repo = await openRepo(cwd);
  if (!repo) return null;
  const file = (await getProjectChanges(cwd)).files.find((f) => f.path === path);
  if (!file) return null;

  const options = ['--no-color', '--no-renames', '--no-ext-diff', '--no-textconv'];
  const diff =
    file.status === 'untracked'
      ? // --no-index exits with 1 when the files differ
        await git(repo.root, ['diff', '--no-index', ...options, '--', '/dev/null', path], [0, 1])
      : await git(repo.root, ['diff', repo.base, ...options, '--', path]);
  return { diff: diff.slice(0, MAX_DIFF_CHARS), truncated: diff.length > MAX_DIFF_CHARS };
}
