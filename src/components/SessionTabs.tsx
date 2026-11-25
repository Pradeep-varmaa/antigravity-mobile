'use client';

import React from 'react';
import { SessionInfo } from '../../packages/protocol/src';

interface SessionTabsProps {
  sessions: SessionInfo[];
  activeSessionId?: string;
  onSelectSession: (id: string) => void;
  onNewSession: () => void;
  onKillSession?: (id: string) => void;
}

export function SessionTabs({
  sessions,
  activeSessionId,
  onSelectSession,
  onNewSession,
  onKillSession,
}: SessionTabsProps) {
  return (
    <div className="mobile-tabs flex items-center gap-1.5 px-3 py-2 bg-neutral-950 border-b border-neutral-800/80 overflow-x-auto no-scrollbar shrink-0">
      {sessions.map((sess) => {
        const isActive = sess.id === activeSessionId;
        const isRunning = sess.status === 'running';
        const isWaiting = sess.status === 'waiting';

        return (
          <div
            key={sess.id}
            onClick={() => onSelectSession(sess.id)}
            className={`group flex items-center gap-2 px-3 py-1.5 rounded-xl text-xs font-medium cursor-pointer transition-all border shrink-0 ${
              isActive
                ? 'bg-neutral-800 text-neutral-100 border-neutral-700 shadow-sm'
                : 'bg-neutral-900/60 text-neutral-400 hover:text-neutral-200 border-transparent hover:bg-neutral-900'
            }`}
          >
            {/* Status indicator dot */}
            <span className="relative flex h-2 w-2">
              {isWaiting && (
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-amber-400 opacity-75"></span>
              )}
              <span
                className={`relative inline-flex rounded-full h-2 w-2 ${
                  isWaiting
                    ? 'bg-amber-400'
                    : isRunning
                    ? 'bg-emerald-400 animate-pulse'
                    : 'bg-neutral-500'
                }`}
              />
            </span>

            <span className="truncate max-w-[120px]">{sess.title || sess.projectName}</span>

            {onKillSession && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onKillSession(sess.id);
                }}
                className={`px-1.5 py-0.5 rounded hover:bg-neutral-700/80 hover:text-red-300 ml-1 text-xs transition-opacity ${
                  isActive ? 'opacity-90' : 'opacity-70 sm:opacity-0 sm:group-hover:opacity-80'
                }`}
                title="Exit and remove session"
                aria-label="Close session"
              >
                ✕
              </button>
            )}
          </div>
        );
      })}

      <button
        type="button"
        onClick={onNewSession}
        className="flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-emerald-400 hover:text-emerald-300 bg-emerald-950/60 hover:bg-emerald-950 border border-emerald-800/60 rounded-xl shrink-0 active:scale-95 transition-all"
      >
        <span>＋ New</span>
      </button>
    </div>
  );
}
