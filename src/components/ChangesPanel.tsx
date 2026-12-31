'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { DiffLines } from './ChatView';

interface ChangedFile {
  path: string;
  status: 'added' | 'modified' | 'deleted' | 'untracked' | 'conflicted';
  additions?: number;
  deletions?: number;
}

interface Changes {
  isRepo: boolean;
  branch?: string;
  files: ChangedFile[];
  truncated: boolean;
}

interface ChangesPanelProps {
  sessionId: string;
  serverUrl: string;
  token: string;
  /** The list reloads whenever this changes, e.g. when the agent finishes. */
  status?: string;
}

const STATUS_STYLE: Record<ChangedFile['status'], { label: string; className: string }> = {
  added: { label: 'A', className: 'text-emerald-400' },
  untracked: { label: 'New', className: 'text-emerald-400' },
  modified: { label: 'M', className: 'text-amber-300' },
  deleted: { label: 'D', className: 'text-red-400' },
  conflicted: { label: '!', className: 'text-red-400' },
};

async function getJson<T>(url: string, token: string): Promise<T> {
  const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || `Server returned ${res.status}`);
  return data;
}

function FileDiff({ url, token }: { url: string; token: string }) {
  const [result, setResult] = useState<{ diff?: string; truncated?: boolean; error?: string }>({});

  useEffect(() => {
    let ignore = false;
    getJson<{ diff: string; truncated: boolean }>(url, token)
      .then((data) => !ignore && setResult(data))
      .catch((err: Error) => !ignore && setResult({ error: err.message }));
    return () => {
      ignore = true;
    };
  }, [url, token]);

  if (result.error) return <p className="p-3 text-xs text-red-400">{result.error}</p>;
  if (result.diff === undefined) return <p className="p-3 text-xs text-neutral-500">Loading diff...</p>;

  // Skip git's file header: the row above already names the file
  const firstHunk = result.diff.search(/^@@/m);
  if (firstHunk === -1) {
    return <p className="p-3 text-xs text-neutral-500">No text to show (empty or binary file).</p>;
  }
  return (
    <div className="bg-neutral-950 text-[11px] font-mono">
      <DiffLines diffText={result.diff.slice(firstHunk).trimEnd()} />
      {result.truncated && (
        <p className="p-3 text-xs text-amber-300">This diff is long, so only the start is shown.</p>
      )}
    </div>
  );
}

export function ChangesPanel({ sessionId, serverUrl, token, status }: ChangesPanelProps) {
  const [changes, setChanges] = useState<Changes | null>(null);
  const [error, setError] = useState('');
  const [openPath, setOpenPath] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  const endpoint = `${serverUrl}/api/sessions/changes?sessionId=${encodeURIComponent(sessionId)}`;

  const refresh = useCallback(() => setVersion((v) => v + 1), []);

  useEffect(() => {
    let ignore = false;
    getJson<Changes>(endpoint, token)
      .then((data) => {
        if (ignore) return;
        setChanges(data);
        setError('');
      })
      .catch((err: Error) => !ignore && setError(err.message));
    return () => {
      ignore = true;
    };
  }, [endpoint, token, status, version]);

  const files = changes?.files ?? [];
  const added = files.reduce((sum, f) => sum + (f.additions ?? 0), 0);
  const removed = files.reduce((sum, f) => sum + (f.deletions ?? 0), 0);

  let message = '';
  if (error) message = `Could not load changes: ${error}`;
  else if (!changes) message = 'Loading changes...';
  else if (!changes.isRepo) message = 'This project is not a git repository, so there is nothing to compare.';
  else if (files.length === 0) message = 'No uncommitted changes.';

  return (
    <div className="flex-1 flex flex-col min-h-0 bg-neutral-950">
      <div className="flex items-center justify-between gap-2 px-3 py-2 bg-neutral-900 border-b border-neutral-800 text-xs shrink-0">
        <div className="flex items-center gap-2 min-w-0 text-neutral-300">
          <span className="font-semibold shrink-0">
            {files.length} {files.length === 1 ? 'file' : 'files'}
          </span>
          <span className="text-emerald-400 font-mono shrink-0">+{added}</span>
          <span className="text-red-400 font-mono shrink-0">-{removed}</span>
          {changes?.branch && <span className="truncate text-neutral-500 font-mono">{changes.branch}</span>}
        </div>
        <button
          type="button"
          onClick={refresh}
          className="px-2.5 py-1 rounded-lg bg-neutral-800 hover:bg-neutral-700 text-neutral-200 border border-neutral-700 shrink-0"
        >
          Refresh
        </button>
      </div>

      <div className="flex-1 overflow-y-auto min-h-0">
        {message && <p className="p-6 text-center text-xs text-neutral-400">{message}</p>}
        {!error &&
          files.map((file) => {
            const isOpen = openPath === file.path;
            const style = STATUS_STYLE[file.status];
            return (
              <div key={file.path} className="border-b border-neutral-800">
                <button
                  type="button"
                  aria-expanded={isOpen}
                  onClick={() => setOpenPath(isOpen ? null : file.path)}
                  className="w-full flex items-center gap-2 px-3 py-2.5 text-left text-xs hover:bg-neutral-900"
                >
                  <span className={`w-7 shrink-0 font-mono font-semibold ${style.className}`} title={file.status}>
                    {style.label}
                  </span>
                  <span className="flex-1 min-w-0 break-all font-mono text-neutral-200">{file.path}</span>
                  {file.additions !== undefined && (
                    <span className="shrink-0 font-mono">
                      <span className="text-emerald-400">+{file.additions}</span>{' '}
                      <span className="text-red-400">-{file.deletions}</span>
                    </span>
                  )}
                  <span className="shrink-0 text-neutral-500">{isOpen ? '▼' : '▶'}</span>
                </button>
                {isOpen && (
                  <FileDiff
                    key={`${version}-${status}`}
                    url={`${endpoint}&path=${encodeURIComponent(file.path)}`}
                    token={token}
                  />
                )}
              </div>
            );
          })}
        {changes?.truncated && (
          <p className="p-3 text-xs text-amber-300">Too many changes: only the first 500 files are listed.</p>
        )}
      </div>
    </div>
  );
}
