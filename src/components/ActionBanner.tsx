'use client';

import React from 'react';

interface ActionBannerProps {
  prompt?: string;
  onApprove: () => void;
  onReject: () => void;
}

export function ActionBanner({ prompt, onApprove, onReject }: ActionBannerProps) {
  return (
    <div className="bg-amber-950/80 border-y border-amber-600/40 p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 animate-in slide-in-from-bottom duration-200 backdrop-blur-sm">
      <div className="flex items-center gap-2.5">
        <span className="flex h-2.5 w-2.5 relative">
          <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-amber-400 opacity-75"></span>
          <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-amber-500"></span>
        </span>
        <div>
          <div className="text-xs font-semibold text-amber-300 uppercase tracking-wider">
            Approval Required
          </div>
          <div className="text-xs text-amber-100/90 font-mono">
            {prompt || 'The agent is requesting permission to execute this step.'}
          </div>
        </div>
      </div>

      <div className="flex items-center gap-2 shrink-0">
        <button
          type="button"
          onClick={onReject}
          className="flex-1 sm:flex-none px-4 py-1.5 text-xs font-medium text-neutral-300 bg-neutral-800/80 hover:bg-neutral-800 border border-neutral-700 rounded-lg active:scale-95 transition-all"
        >
          ✕ Reject (n)
        </button>
        <button
          type="button"
          onClick={onApprove}
          className="flex-1 sm:flex-none px-4 py-1.5 text-xs font-semibold text-neutral-950 bg-amber-400 hover:bg-amber-300 rounded-lg shadow-md shadow-amber-400/20 active:scale-95 transition-all"
        >
          ✓ Approve (y)
        </button>
      </div>
    </div>
  );
}
