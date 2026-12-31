'use client';

import React, { useEffect, useRef, useState } from 'react';
import { ChatMessage } from '../../packages/protocol/src';

interface ChatViewProps {
  messages: ChatMessage[];
  status?: string;
}

export function DiffLines({ diffText }: { diffText: string }) {
  return (
    <div className="p-2 overflow-x-auto max-h-[60vh] space-y-0.5 leading-relaxed">
      {diffText.split('\n').map((line, idx) => {
        const isAdd = line.startsWith('+') && !line.startsWith('+++');
        const isDel = line.startsWith('-') && !line.startsWith('---');
        const isHunk = line.startsWith('@@');
        let lineClass = 'text-neutral-400';
        if (isAdd) lineClass = 'diff-add text-emerald-300 font-medium';
        else if (isDel) lineClass = 'diff-del text-rose-300 font-medium';
        else if (isHunk) lineClass = 'text-sky-400 bg-neutral-900/60 font-semibold';
        return (
          <div key={idx} className={`px-2 py-0.5 rounded ${lineClass} whitespace-pre`}>
            {line || ' '}
          </div>
        );
      })}
    </div>
  );
}

function DiffViewer({ diffText }: { diffText: string }) {
  const [collapsed, setCollapsed] = useState(false);
  const lines = diffText.split('\n');
  const fileHeader =
    lines.find((l) => l.startsWith('diff --git')) ||
    lines.find((l) => l.startsWith('+++')) ||
    'Modified File';
  const cleanHeader = fileHeader
    .replace(/^diff --git a\//, '')
    .replace(/^diff --git /, '')
    .replace(/^--- a\//, '')
    .replace(/^\+\+\+ b\//, '');

  return (
    <div className="my-2 border border-neutral-800 rounded-xl overflow-hidden bg-neutral-950 text-xs font-mono">
      <div
        onClick={() => setCollapsed(!collapsed)}
        className="px-3 py-2 bg-neutral-900 border-b border-neutral-800 flex items-center justify-between cursor-pointer hover:bg-neutral-800 select-none"
      >
        <div className="flex items-center gap-2 text-neutral-300">
          <span className="text-amber-400">📄</span>
          <span className="font-semibold truncate max-w-[200px]">{cleanHeader}</span>
        </div>
        <span className="text-[10px] text-neutral-500 font-sans shrink-0">
          {collapsed ? '▶ Expand' : '▼ Collapse'}
        </span>
      </div>
      {!collapsed && <DiffLines diffText={diffText} />}
    </div>
  );
}

function CodeBlock({ code, lang }: { code: string; lang?: string }) {
  const [copied, setCopied] = useState(false);
  const copy = () => {
    navigator.clipboard?.writeText(code).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };
  return (
    <div className="my-2 rounded-xl overflow-hidden border border-neutral-800 bg-neutral-950">
      <div className="flex items-center justify-between px-3 py-1.5 bg-neutral-900 border-b border-neutral-800">
        <span className="text-[10px] font-mono text-neutral-500">{lang || 'code'}</span>
        <button
          onClick={copy}
          className="text-[10px] text-neutral-400 hover:text-emerald-400 transition-colors px-1.5 py-0.5 rounded bg-neutral-800 hover:bg-neutral-700"
        >
          {copied ? '✅ Copied' : '📋 Copy'}
        </button>
      </div>
      <pre className="p-3 overflow-x-auto text-[11px] leading-relaxed text-neutral-200 font-mono whitespace-pre">
        {code}
      </pre>
    </div>
  );
}

function FormattedContent({ content }: { content: string }) {
  // git diff
  if (content.includes('diff --git') || (content.includes('@@ -') && content.includes('+++ '))) {
    const diffStart =
      content.indexOf('diff --git') !== -1 ? content.indexOf('diff --git') : content.indexOf('@@ -');
    const beforeDiff = content.slice(0, diffStart).trim();
    return (
      <div className="space-y-2">
        {beforeDiff && <div className="whitespace-pre-wrap">{renderInline(beforeDiff)}</div>}
        <DiffViewer diffText={content.slice(diffStart)} />
      </div>
    );
  }

  // fenced code blocks
  if (content.includes('```')) {
    const parts: React.ReactNode[] = [];
    const codeRegex = /```(\w*)\n?([\s\S]*?)```/g;
    let lastIdx = 0;
    let m: RegExpExecArray | null;
    let key = 0;
    while ((m = codeRegex.exec(content)) !== null) {
      const before = content.slice(lastIdx, m.index);
      if (before) parts.push(<div key={key++} className="whitespace-pre-wrap">{renderInline(before)}</div>);
      parts.push(<CodeBlock key={key++} code={m[2].trimEnd()} lang={m[1] || undefined} />);
      lastIdx = m.index + m[0].length;
    }
    const after = content.slice(lastIdx);
    if (after) parts.push(<div key={key++} className="whitespace-pre-wrap">{renderInline(after)}</div>);
    return <div className="space-y-1">{parts}</div>;
  }

  return <div className="whitespace-pre-wrap leading-relaxed">{renderInline(content)}</div>;
}

/** Render **bold**, *italic*, `inline-code` and bullet lists inline */
function renderInline(text: string): React.ReactNode {
  // Split by lines to handle bullet lists
  const lines = text.split('\n');
  return (
    <>
      {lines.map((line, li) => {
        const isBullet = /^(\s*[-*•]\s+)/.test(line);
        const isNumbered = /^(\s*\d+\.\s+)/.test(line);
        const isHeading2 = /^##\s+/.test(line);
        const isHeading3 = /^###\s+/.test(line);
        const stripped = line
          .replace(/^##\s+/, '')
          .replace(/^###\s+/, '')
          .replace(/^[\s*•-]+\s*/, '')
          .replace(/^\d+\.\s*/, '');

        const inlineFormatted = renderInlineFormatting(stripped);
        const trailing = li < lines.length - 1 ? '\n' : '';

        if (isHeading2) return <div key={li} className="font-bold text-neutral-100 text-sm mt-2 mb-1">{inlineFormatted}</div>;
        if (isHeading3) return <div key={li} className="font-semibold text-neutral-200 text-xs mt-1.5 mb-0.5">{inlineFormatted}</div>;
        if (isBullet || isNumbered) {
          return (
            <div key={li} className="flex gap-2 my-0.5">
              <span className="text-emerald-400 shrink-0 mt-0.5">{isNumbered ? line.match(/^\d+/)![0] + '.' : '•'}</span>
              <span>{inlineFormatted}</span>
            </div>
          );
        }
        return <span key={li}>{inlineFormatted}{trailing}</span>;
      })}
    </>
  );
}

function renderInlineFormatting(text: string): React.ReactNode {
  const parts: React.ReactNode[] = [];
  // Match **bold**, *italic*, `code`
  const regex = /(\*\*(.+?)\*\*|\*(.+?)\*|`([^`]+)`)/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let k = 0;
  while ((m = regex.exec(text)) !== null) {
    if (m.index > last) parts.push(<span key={k++}>{text.slice(last, m.index)}</span>);
    if (m[2]) parts.push(<strong key={k++} className="font-semibold text-neutral-100">{m[2]}</strong>);
    else if (m[3]) parts.push(<em key={k++} className="italic text-neutral-300">{m[3]}</em>);
    else if (m[4]) parts.push(<code key={k++} className="bg-neutral-800 text-amber-300 rounded px-1 py-0.5 text-[10px] font-mono">{m[4]}</code>);
    last = m.index + m[0].length;
  }
  if (last < text.length) parts.push(<span key={k++}>{text.slice(last)}</span>);
  return parts.length > 0 ? <>{parts}</> : <>{text}</>;
}

export function ChatView({ messages, status = 'idle' }: ChatViewProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
      if (distanceFromBottom < 120) {
        el.scrollTop = el.scrollHeight;
      }
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  return (
    <div
      ref={containerRef}
      className="flex-1 overflow-y-auto p-3 sm:p-4 flex flex-col gap-3 bg-neutral-950 text-neutral-100 min-h-0"
      style={{ WebkitOverflowScrolling: 'touch' }}
    >
      {messages.length === 0 ? (
        <div className="mobile-empty-state flex flex-col items-center justify-center h-full text-center text-neutral-500 py-6 sm:py-16 space-y-3">
          <div className="text-4xl">💬</div>
          <div className="text-sm font-semibold text-neutral-400">Chat with agy</div>
          <div className="text-xs text-neutral-600 max-w-xs leading-relaxed">
            Type any question or task below. Use <code className="bg-neutral-800 px-1 rounded text-amber-300">!command</code> for shell, or just ask naturally.
          </div>
        </div>
      ) : (
        messages.map((msg) => {
          const isUser = msg.role === 'user';
          return (
            <div key={msg.id} className={`flex flex-col ${isUser ? 'items-end' : 'items-start'}`}>
              {!isUser && (
                <div className="flex items-center gap-1.5 mb-1 ml-1">
                  <span className="text-[10px] font-semibold text-emerald-400 uppercase tracking-wider">agy</span>
                </div>
              )}
              <div
                className={`max-w-[92%] rounded-2xl px-3.5 py-2.5 text-xs sm:text-sm leading-relaxed shadow-sm ${
                  isUser
                    ? 'bg-emerald-600 text-white rounded-br-sm'
                    : 'bg-neutral-900 border border-neutral-800 text-neutral-200 rounded-bl-sm'
                }`}
              >
                <FormattedContent content={msg.content} />
              </div>
              <span className="text-[10px] text-neutral-600 mt-1 px-1">
                {new Date(msg.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
              </span>
            </div>
          );
        })
      )}

      {status === 'running' && (
        <div className="flex items-center gap-2.5 self-start">
          <div className="w-8 h-8 rounded-full bg-emerald-950 border border-emerald-800/60 flex items-center justify-center shrink-0">
            <span className="text-sm">🤖</span>
          </div>
          <div className="flex gap-1 items-center px-3 py-2 bg-neutral-900 border border-neutral-800 rounded-2xl rounded-bl-sm">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-bounce" style={{ animationDelay: '0ms' }} />
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-bounce" style={{ animationDelay: '150ms' }} />
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-bounce" style={{ animationDelay: '300ms' }} />
          </div>
        </div>
      )}

      <div ref={endRef} />
    </div>
  );
}
