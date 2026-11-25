'use client';

import React, { useState } from 'react';
import { ProjectSummary } from '../../packages/protocol/src';

interface ProjectPickerProps {
  projects: ProjectSummary[];
  onSelectProject: (project: ProjectSummary) => void;
  onRefresh: () => void;
  isLoading?: boolean;
  onSignOut?: () => void;
}

export function ProjectPicker({
  projects,
  onSelectProject,
  onRefresh,
  isLoading = false,
  onSignOut,
}: ProjectPickerProps) {
  const [query, setQuery] = useState('');

  const filtered = projects.filter((p) => {
    const q = query.toLowerCase();
    return (
      p.name.toLowerCase().includes(q) ||
      (p.framework && p.framework.toLowerCase().includes(q)) ||
      (p.gitBranch && p.gitBranch.toLowerCase().includes(q))
    );
  });

  return (
    <div className="flex flex-col h-full bg-neutral-950 text-neutral-100 p-4 overflow-hidden min-h-0">
      <div className="flex items-center justify-between gap-3 mb-4 shrink-0">
        <div>
          <h2 className="text-lg font-bold text-neutral-100 flex items-center gap-2">
            <span>📁 Discovered PC Projects</span>
            <span className="text-xs px-2 py-0.5 rounded-full bg-neutral-800 text-neutral-400 font-normal">
              {projects.length}
            </span>
          </h2>
          <p className="text-xs text-neutral-400">
            Detected development repositories on your local computer
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onRefresh}
            disabled={isLoading}
            className="p-2 text-neutral-400 hover:text-neutral-100 bg-neutral-900 border border-neutral-800 rounded-xl active:scale-95 transition-all text-xs flex items-center gap-1.5 shrink-0"
            title="Rescan PC folders"
          >
            <svg
              xmlns="http://www.w3.org/2000/svg"
              viewBox="0 0 20 20"
              fill="currentColor"
              className={`w-4 h-4 ${isLoading ? 'animate-spin text-emerald-400' : ''}`}
            >
              <path
                fillRule="evenodd"
                d="M15.312 11.424a5.5 5.5 0 0 1-9.201 2.466l-.312-.311h2.433a.75.75 0 0 0 0-1.5H3.75a.75.75 0 0 0-.75.75v4.482a.75.75 0 0 0 1.5 0v-2.128l.422.422a7 7 0 0 0 11.89-3.238.75.75 0 0 0-1.5-.45Z"
                clipRule="evenodd"
              />
              <path
                fillRule="evenodd"
                d="M4.688 8.576a5.5 5.5 0 0 1 9.201-2.466l.312.311h-2.433a.75.75 0 0 0 0 1.5h4.482a.75.75 0 0 0 .75-.75V2.689a.75.75 0 0 0-1.5 0v2.128l-.422-.422a7 7 0 0 0-11.89 3.238.75.75 0 0 0 1.5.45Z"
                clipRule="evenodd"
              />
            </svg>
            <span className="hidden sm:inline">Rescan</span>
          </button>

          {onSignOut && (
            <button
              type="button"
              onClick={onSignOut}
              className="px-2.5 py-1.5 text-red-300 hover:text-red-100 bg-red-950/80 hover:bg-red-900 border border-red-800/80 rounded-xl active:scale-95 transition-all text-xs flex items-center gap-1.5 font-semibold shrink-0"
              title="Sign out of agy-mobile"
            >
              <span>🚪</span>
              <span>Sign Out</span>
            </button>
          )}
        </div>
      </div>

      {/* Search Filter */}
      <div className="relative mb-3 shrink-0">
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Filter projects by name, branch, or framework..."
          className="w-full bg-neutral-900 border border-neutral-800 rounded-xl px-3.5 py-2 text-base sm:text-sm text-neutral-100 placeholder-neutral-500 focus:outline-none focus:border-emerald-500/80"
        />
        {query && (
          <button
            onClick={() => setQuery('')}
            className="absolute right-3 top-2.5 text-xs text-neutral-400 hover:text-neutral-200"
          >
            ✕
          </button>
        )}
      </div>

      {/* Project Cards List */}
      <div className="flex-1 overflow-y-auto flex flex-col gap-3.5 pr-1 min-h-0 pb-8">
        {filtered.length === 0 ? (
          <div className="text-center py-12 text-neutral-500 text-sm">
            {query ? 'No projects match your filter.' : 'No projects detected in configured root folders.'}
          </div>
        ) : (
          filtered.map((proj) => (
            <div
              key={proj.id}
              className="p-4 bg-neutral-900/90 border border-neutral-800/80 hover:border-neutral-700 rounded-2xl transition-all shadow-sm flex flex-col justify-between gap-3 shrink-0"
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="font-semibold text-neutral-100 text-sm flex items-center gap-2">
                    <span>{proj.name}</span>
                    {proj.activeSessions > 0 && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium bg-emerald-950 text-emerald-400 border border-emerald-800/80">
                        <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                        {proj.activeSessions} active
                      </span>
                    )}
                  </div>
                  <div className="text-xs text-neutral-400 truncate max-w-xs font-mono mt-0.5" title={proj.path}>
                    {proj.path}
                  </div>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  {proj.framework && (
                    <span className="text-[11px] font-medium px-2 py-0.5 rounded-md bg-neutral-800 text-neutral-300 border border-neutral-700/60">
                      {proj.framework}
                    </span>
                  )}
                </div>
              </div>

              <div className="flex items-center justify-between pt-1 border-t border-neutral-800/60 text-xs text-neutral-400">
                <div className="flex items-center gap-3">
                  {proj.gitBranch && (
                    <span className="flex items-center gap-1 text-emerald-400/90 font-mono text-[11px]">
                      <span>🌿</span> {proj.gitBranch}
                    </span>
                  )}
                  {proj.devPort && (
                    <span className="font-mono text-[11px] text-neutral-500">
                      port:{proj.devPort}
                    </span>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => onSelectProject(proj)}
                  className="px-3 py-1.5 text-xs font-medium bg-emerald-500 hover:bg-emerald-400 text-neutral-950 rounded-xl active:scale-95 transition-all shadow-sm flex items-center gap-1.5"
                >
                  <span>＋ Launch agy</span>
                </button>
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
