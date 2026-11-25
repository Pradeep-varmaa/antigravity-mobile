'use client';

import React from 'react';

interface KeyBarProps {
  onSendKey: (key: 'ctrl_c' | 'esc' | 'tab' | 'up' | 'down' | 'enter') => void;
  onClearTerminal?: () => void;
  disabled?: boolean;
}

export function KeyBar({ onSendKey, onClearTerminal, disabled = false }: KeyBarProps) {
  const keys: Array<{ label: string; key: 'ctrl_c' | 'esc' | 'tab' | 'up' | 'down'; variant?: 'danger' | 'default' }> = [
    { label: '^C (Stop)', key: 'ctrl_c', variant: 'danger' },
    { label: 'Esc', key: 'esc' },
    { label: 'Tab', key: 'tab' },
    { label: '▲ Up', key: 'up' },
    { label: '▼ Down', key: 'down' },
  ];

  return (
    <div className="mobile-keybar flex items-center gap-1.5 px-3 py-2 bg-neutral-900 border-t border-neutral-800 overflow-x-auto no-scrollbar select-none shrink-0">
      {keys.map((k) => (
        <button
          key={k.key}
          type="button"
          disabled={disabled}
          onClick={() => onSendKey(k.key)}
          className={`px-3 py-1.5 text-xs font-mono font-medium rounded-lg active:scale-95 transition-all shadow-sm shrink-0 ${
            k.variant === 'danger'
              ? 'bg-red-950/80 hover:bg-red-900 text-red-200 border border-red-800/60'
              : 'bg-neutral-800 hover:bg-neutral-700 text-neutral-200 border border-neutral-700/60'
          } ${disabled ? 'opacity-40 cursor-not-allowed' : 'cursor-pointer'}`}
        >
          {k.label}
        </button>
      ))}

      {onClearTerminal && (
        <button
          type="button"
          onClick={onClearTerminal}
          className="px-2.5 py-1.5 text-xs font-mono text-neutral-400 bg-neutral-900/60 hover:text-neutral-200 rounded-lg border border-neutral-800 shrink-0 ml-auto"
        >
          Clear
        </button>
      )}
    </div>
  );
}
