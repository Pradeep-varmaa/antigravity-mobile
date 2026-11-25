'use client';

import React, { useState, useRef, useEffect } from 'react';

interface ComposerProps {
  onSendPrompt: (prompt: string) => void;
  disabled?: boolean;
  placeholder?: string;
}

const QUICK_CHIPS = [
  { label: '📋 List files', value: '!dir' },
  { label: '🔍 Git status', value: '!git status' },
  { label: '📦 Show packages', value: '!cat package.json' },
  { label: '🧪 Run tests', value: '!npm test' },
  { label: '🏗️ Build', value: '!npm run build' },
  { label: '📝 Explain code', value: 'Explain what this project does' },
  { label: '🐛 Find bugs', value: 'Find any bugs or issues in this project' },
  { label: '✨ Improve code', value: 'Suggest improvements to this codebase' },
];

export function Composer({
  onSendPrompt,
  disabled = false,
  placeholder = 'Ask agy or type !command...',
}: ComposerProps) {
  const [text, setText] = useState('');
  const [showTips, setShowTips] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const handleSubmit = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const trimmed = text.trim();
    if (!trimmed || disabled) return;
    onSendPrompt(trimmed);
    setText('');
    if (textareaRef.current) {
      textareaRef.current.style.height = 'auto';
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSubmit();
    }
  };

  const handleChip = (val: string) => {
    onSendPrompt(val);
  };

  // Auto-resize textarea
  useEffect(() => {
    if (textareaRef.current) {
      textareaRef.current.style.height = 'auto';
      textareaRef.current.style.height = `${Math.min(textareaRef.current.scrollHeight, 120)}px`;
    }
  }, [text]);

  return (
    <div className="shrink-0 border-t border-neutral-800 bg-neutral-950">
      {/* Quick action chips */}
      <div className="mobile-composer-chips flex gap-1.5 px-3 pt-2 pb-0 overflow-x-auto no-scrollbar"
        style={{ WebkitOverflowScrolling: 'touch' }}
      >
        {QUICK_CHIPS.map((chip) => (
          <button
            key={chip.value}
            type="button"
            onClick={() => handleChip(chip.value)}
            disabled={disabled}
            className="flex-shrink-0 px-2.5 py-1 text-[11px] rounded-full border border-neutral-700 bg-neutral-900 text-neutral-300 hover:bg-neutral-800 hover:border-neutral-600 hover:text-neutral-100 active:scale-95 transition-all disabled:opacity-40"
          >
            {chip.label}
          </button>
        ))}
      </div>

      {/* Composer row */}
      <form onSubmit={handleSubmit} className="mobile-composer-form p-2.5 flex items-end gap-2">
        {/* Tips button */}
        <button
          type="button"
          onClick={() => setShowTips(!showTips)}
          className="p-2 rounded-xl text-neutral-500 hover:text-amber-300 hover:bg-neutral-800 transition-colors shrink-0 self-end"
          title="Prompt tips"
          aria-label="Show prompt tips"
        >
          <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" fill="currentColor" className="w-4 h-4">
            <path fillRule="evenodd" d="M18 10a8 8 0 1 1-16 0 8 8 0 0 1 16 0ZM8.94 6.94a.75.75 0 1 1-1.061-1.061 3 3 0 1 1 2.871 5.026v.345a.75.75 0 0 1-1.5 0v-.5c0-.72.57-1.172 1.081-1.287A1.5 1.5 0 1 0 8.94 6.94ZM10 15a1 1 0 1 0 0-2 1 1 0 0 0 0 2Z" clipRule="evenodd" />
          </svg>
        </button>

        {/* Text input */}
        <div className="relative flex-1 bg-neutral-900 border border-neutral-800 focus-within:border-emerald-500/80 rounded-2xl overflow-hidden transition-colors">
          <textarea
            ref={textareaRef}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder={placeholder}
            rows={1}
            disabled={disabled}
            className="w-full resize-none bg-transparent px-3.5 py-2.5 text-base sm:text-sm text-neutral-100 placeholder-neutral-500 focus:outline-none max-h-28 overflow-y-auto"
          />
        </div>

        {/* Send button */}
        <button
          type="submit"
          disabled={disabled || !text.trim()}
          className={`p-2.5 rounded-xl font-medium flex items-center justify-center transition-all shrink-0 ${
            text.trim() && !disabled
              ? 'bg-emerald-500 hover:bg-emerald-400 text-neutral-950 active:scale-95 shadow-lg shadow-emerald-500/20'
              : 'bg-neutral-800 text-neutral-500 cursor-not-allowed opacity-60'
          }`}
          aria-label="Send Prompt"
        >
          <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor" className="w-5 h-5">
            <path d="M3.478 2.404a.75.75 0 0 0-.926.941l2.432 7.905H13.5a.75.75 0 0 1 0 1.5H4.984l-2.432 7.905a.75.75 0 0 0 .926.94 60.519 60.519 0 0 0 18.445-8.986.75.75 0 0 0 0-1.218A60.517 60.517 0 0 0 3.478 2.404Z" />
          </svg>
        </button>
      </form>

      {/* Tips panel */}
      {showTips && (
        <div className="mx-2.5 mb-2.5 p-3 bg-neutral-900 border border-amber-800/50 rounded-xl text-xs text-neutral-300 space-y-2 shadow-lg">
          <div className="flex items-center justify-between">
            <span className="font-semibold text-amber-300 text-[11px] uppercase tracking-wider">💡 Prompt Tips</span>
            <button onClick={() => setShowTips(false)} className="text-neutral-500 hover:text-neutral-200 text-base leading-none">×</button>
          </div>
          <div className="space-y-1.5 text-[11px] leading-relaxed">
            <div><span className="text-emerald-400 font-mono">!dir</span> <span className="text-neutral-500">→</span> Run shell command</div>
            <div><span className="text-emerald-400 font-mono">!git status</span> <span className="text-neutral-500">→</span> Git shell command</div>
            <div><span className="text-neutral-200">Be specific:</span> <span className="text-neutral-400">"Add a login form to pages/login.tsx using Tailwind"</span></div>
            <div><span className="text-neutral-200">Give context:</span> <span className="text-neutral-400">"Fix the TypeScript error in apps/server/src/index.ts line 42"</span></div>
            <div><span className="text-neutral-200">Multi-step:</span> <span className="text-neutral-400">"Create a REST API endpoint for /api/users that returns mock data"</span></div>
            <div><span className="text-neutral-200">Follow-up:</span> <span className="text-neutral-400">agy remembers conversation — just continue naturally</span></div>
          </div>
        </div>
      )}
    </div>
  );
}
