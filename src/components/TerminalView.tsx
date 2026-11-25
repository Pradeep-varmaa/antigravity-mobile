'use client';

import React, { useEffect, useRef, useState } from 'react';

interface TerminalViewProps {
  output: string;
  status?: string;
}

export function TerminalView({ output, status = 'idle' }: TerminalViewProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [autoScroll, setAutoScroll] = useState(true);
  const [copied, setCopied] = useState(false);
  const isTouchingRef = useRef(false);

  useEffect(() => {
    if (autoScroll && !isTouchingRef.current && containerRef.current) {
      containerRef.current.scrollTop = containerRef.current.scrollHeight;
    }
  }, [output, autoScroll]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      if (autoScroll && !isTouchingRef.current) {
        el.scrollTop = el.scrollHeight;
      }
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [autoScroll]);

  const handleScroll = () => {
    if (!containerRef.current) return;
    const { scrollTop, scrollHeight, clientHeight } = containerRef.current;
    setAutoScroll(scrollHeight - scrollTop - clientHeight < 60);
  };

  const handleTouchStart = () => {
    isTouchingRef.current = true;
  };

  const handleTouchEnd = () => {
    setTimeout(() => {
      isTouchingRef.current = false;
      if (containerRef.current) {
        const { scrollTop, scrollHeight, clientHeight } = containerRef.current;
        setAutoScroll(scrollHeight - scrollTop - clientHeight < 60);
      }
    }, 300);
  };

  const handleWheel = (e: React.WheelEvent) => {
    if (e.deltaY < 0) setAutoScroll(false);
  };

  const copyOutput = () => {
    const plainText = output.replace(/\x1b\[[0-9;]*[a-zA-Z]/g, '');
    navigator.clipboard?.writeText(plainText).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  return (
    <div className="relative flex-1 h-full w-full bg-neutral-950 font-mono text-xs overflow-hidden flex flex-col min-h-0">
      {/* Top terminal bar */}
      <div className="flex items-center justify-between px-3 py-1.5 bg-neutral-900/80 border-b border-neutral-800 text-[11px] text-neutral-400 select-none shrink-0">
        <div className="flex items-center gap-2">
          <span className="flex gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-red-500/80 inline-block" />
            <span className="w-2.5 h-2.5 rounded-full bg-amber-500/80 inline-block" />
            <span className="w-2.5 h-2.5 rounded-full bg-emerald-500/80 inline-block" />
          </span>
          <span className="font-semibold text-neutral-300">Terminal</span>
        </div>

        <div className="flex items-center gap-2">
          <span
            className={`text-[10px] uppercase tracking-wider px-2 py-0.5 rounded-full font-semibold ${
              status === 'running'
                ? 'bg-emerald-950 text-emerald-400 border border-emerald-800/80 animate-pulse'
                : status === 'waiting'
                ? 'bg-amber-950 text-amber-300 border border-amber-800/80'
                : 'text-neutral-600'
            }`}
          >
            {status === 'running' ? '⏳ running' : status === 'waiting' ? '⚠️ waiting' : status}
          </span>
          {output && (
            <button
              onClick={copyOutput}
              className="text-[10px] text-neutral-500 hover:text-neutral-200 transition-colors px-1.5 py-0.5 rounded bg-neutral-800 hover:bg-neutral-700"
              title="Copy terminal output"
            >
              {copied ? '✅' : '📋'}
            </button>
          )}
        </div>
      </div>

      {/* Terminal output */}
      <div
        ref={containerRef}
        onScroll={handleScroll}
        onTouchStart={handleTouchStart}
        onTouchEnd={handleTouchEnd}
        onWheel={handleWheel}
        style={{
          WebkitOverflowScrolling: 'touch',
          overscrollBehaviorY: 'contain',
          touchAction: 'pan-y',
        }}
        className="flex-1 p-3 sm:p-4 overflow-y-auto overflow-x-auto whitespace-pre-wrap leading-relaxed text-neutral-200 select-text font-mono min-h-0 text-[11px] sm:text-xs"
      >
        {output ? (
          formatAnsi(output)
        ) : (
          <div className="text-neutral-600 italic">
            Session initialized. Send a prompt or type <span className="text-emerald-600 not-italic">!command</span> for shell...
          </div>
        )}
      </div>

      {/* Jump to bottom fab */}
      {!autoScroll && (
        <button
          type="button"
          onClick={() => {
            setAutoScroll(true);
            if (containerRef.current) {
              containerRef.current.scrollTo({ top: containerRef.current.scrollHeight, behavior: 'smooth' });
            }
          }}
          className="absolute bottom-3 right-3 z-20 flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold shadow-lg shadow-black/50 border border-emerald-400/40 active:scale-95 transition-all"
        >
          ↓ Latest
        </button>
      )}
    </div>
  );
}

// Lightweight ANSI parser for mobile web rendering
function formatAnsi(raw: string): React.ReactNode[] {
  const clean = raw
    .replace(/\x1b\[\?25[hl]/g, '')
    .replace(/\x1b\[[0-9;]*[ABCDEFGJKST]/g, '')
    .replace(/\r\r+/g, '\r');

  const parts = clean.split(/(\x1b\[[0-9;]*m)/g);
  let currentClass = 'text-neutral-300';
  const nodes: React.ReactNode[] = [];

  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    if (!part) continue;

    if (part.startsWith('\x1b[')) {
      if (part.includes('1m')) currentClass += ' font-bold';
      if (part.includes('31m')) currentClass = 'text-red-400 font-semibold';
      else if (part.includes('32m')) currentClass = 'text-emerald-400 font-semibold';
      else if (part.includes('33m')) currentClass = 'text-amber-300';
      else if (part.includes('34m')) currentClass = 'text-blue-400';
      else if (part.includes('35m')) currentClass = 'text-purple-400';
      else if (part.includes('36m')) currentClass = 'text-cyan-400';
      else if (part.includes('90m')) currentClass = 'text-neutral-500';
      else if (part.includes('0m')) currentClass = 'text-neutral-300 font-normal';
      continue;
    }

    nodes.push(
      <span key={i} className={currentClass}>
        {part}
      </span>
    );
  }

  return nodes;
}
