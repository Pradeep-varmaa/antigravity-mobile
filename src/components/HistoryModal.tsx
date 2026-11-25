'use client';

import React, { useState } from 'react';
import { SessionInfo } from '../../packages/protocol/src';

export interface HistoryItem {
  session: SessionInfo;
  snippet?: string;
  matchedField: 'title' | 'project' | 'content';
}

interface HistoryModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSelectSession: (sessionId: string) => void;
  serverUrl?: string;
  token?: string;
}

export function HistoryModal({
  isOpen,
  onClose,
  onSelectSession,
  serverUrl = '',
  token = '',
}: HistoryModalProps) {
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(false);
  const [results, setResults] = useState<HistoryItem[]>([]);
  const [hasSearched, setHasSearched] = useState(false);

  if (!isOpen) return null;

  const handleSearch = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!query.trim()) return;

    setLoading(true);
    setHasSearched(true);
    try {
      const baseUrl = serverUrl || (typeof window !== 'undefined' ? `http://${window.location.hostname}:4040` : '');
      const res = await fetch(
        `${baseUrl}/api/sessions/history?q=${encodeURIComponent(query)}&token=${encodeURIComponent(token)}`
      );
      if (res.ok) {
        const data = await res.json();
        setResults(data.results || []);
      }
    } catch (err) {
      console.error('Failed to search history:', err);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-in fade-in duration-200"
      style={{ top: 'var(--app-offset-top, 0px)', height: 'var(--app-height, 100dvh)' }}
    >
      <div className="bg-neutral-900 border border-neutral-800 rounded-2xl w-full max-w-xl max-h-full flex flex-col shadow-2xl overflow-hidden min-h-0">
        {/* Header */}
        <div className="p-4 border-b border-neutral-800 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <span className="text-xl">🔍</span>
            <h2 className="font-semibold text-neutral-100 text-sm sm:text-base">
              Search Session History & Logs
            </h2>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 text-neutral-400 hover:text-neutral-100 hover:bg-neutral-800 rounded-lg transition-colors"
          >
            ✕
          </button>
        </div>

        {/* Search input bar */}
        <form onSubmit={handleSearch} className="p-4 border-b border-neutral-800 flex gap-2">
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search keywords, errors, commands, projects..."
            className="flex-1 bg-neutral-950 border border-neutral-800 rounded-xl px-3.5 py-2 text-base sm:text-sm text-neutral-100 placeholder:text-neutral-500 focus:outline-none focus:border-emerald-500 transition-colors"
            autoFocus
          />
          <button
            type="submit"
            disabled={loading || !query.trim()}
            className="px-4 py-2 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs sm:text-sm font-medium rounded-xl transition-colors shadow-sm"
          >
            {loading ? 'Searching...' : 'Search'}
          </button>
        </form>

        {/* Results List */}
        <div className="flex-1 overflow-y-auto p-4 flex flex-col gap-3 min-h-0 pb-8">
          {loading && (
            <div className="text-center py-8 text-neutral-500 text-xs sm:text-sm animate-pulse">
              Searching SQLite history database...
            </div>
          )}

          {!loading && hasSearched && results.length === 0 && (
            <div className="text-center py-12 text-neutral-500 space-y-1">
              <div className="text-2xl">📭</div>
              <div className="text-xs sm:text-sm font-medium">No matching sessions found</div>
              <div className="text-[11px] text-neutral-600">
                Try searching for a different keyword or project name.
              </div>
            </div>
          )}

          {!loading && !hasSearched && (
            <div className="text-center py-12 text-neutral-500 space-y-1">
              <div className="text-2xl">⚡</div>
              <div className="text-xs sm:text-sm font-medium">Full SQLite Search</div>
              <div className="text-[11px] text-neutral-600">
                Search through stored session titles, projects, and execution output.
              </div>
            </div>
          )}

          {!loading &&
            results.map((item) => (
              <div
                key={item.session.id}
                onClick={() => {
                  onSelectSession(item.session.id);
                  onClose();
                }}
                className="p-3.5 bg-neutral-950/80 hover:bg-neutral-800/60 border border-neutral-800 hover:border-emerald-500/50 rounded-xl cursor-pointer transition-all group shrink-0"
              >
                <div className="flex items-center justify-between mb-1.5">
                  <div className="flex items-center gap-2">
                    <span className="font-semibold text-xs sm:text-sm text-neutral-200 group-hover:text-emerald-400 transition-colors">
                      {item.session.title}
                    </span>
                    <span className="text-[10px] px-2 py-0.5 rounded-full bg-neutral-800 text-neutral-400 border border-neutral-700/50">
                      {item.session.projectName}
                    </span>
                  </div>
                  <span className="text-[10px] text-neutral-500">
                    {new Date(item.session.lastActiveAt).toLocaleString([], {
                      month: 'short',
                      day: 'numeric',
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </span>
                </div>

                {item.snippet && (
                  <div className="mt-2 text-[11px] font-mono text-neutral-400 bg-neutral-900 p-2 rounded-lg border border-neutral-800/80 overflow-x-auto whitespace-pre-wrap">
                    {item.snippet}
                  </div>
                )}
              </div>
            ))}
        </div>

        {/* Footer */}
        <div className="p-3 bg-neutral-950 border-t border-neutral-800 flex justify-end">
          <button
            onClick={onClose}
            className="px-4 py-1.5 text-xs text-neutral-400 hover:text-neutral-200 rounded-lg transition-colors"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
