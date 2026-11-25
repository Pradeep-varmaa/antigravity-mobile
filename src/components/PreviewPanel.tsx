'use client';

import React, { useState } from 'react';

type DeviceMode = 'full' | 'mobile' | 'tablet';

interface PreviewPanelProps {
  url?: string;
  defaultPort?: number;
  onClose?: () => void;
  isSplitView?: boolean;
}

export function PreviewPanel({ url, defaultPort = 3000, onClose, isSplitView = false }: PreviewPanelProps) {
  const [targetUrl, setTargetUrl] = useState(
    url || (typeof window !== 'undefined' ? `http://${window.location.hostname}:${defaultPort}` : '')
  );
  const [iframeKey, setIframeKey] = useState(0);
  const [deviceMode, setDeviceMode] = useState<DeviceMode>('full');
  const [isFullScreen, setIsFullScreen] = useState(false);

  const containerClasses = isFullScreen
    ? 'fixed inset-0 z-50 flex flex-col bg-neutral-950 text-neutral-100'
    : 'flex flex-col h-full bg-neutral-950 border-l border-neutral-800 text-neutral-100 flex-1';

  return (
    <div className={containerClasses}>
      {/* Browser Bar */}
      <div className="flex items-center justify-between px-3 py-2 bg-neutral-900 border-b border-neutral-800 text-xs gap-2 select-none shrink-0">
        <div className="flex items-center gap-1.5 shrink-0">
          <span className="font-semibold text-neutral-200 hidden sm:inline flex items-center gap-1">
            <span>🌐</span>
            <span>Browser View</span>
          </span>

          {/* Device simulation buttons (great on laptop) */}
          <div className="flex items-center bg-neutral-950 p-0.5 rounded-lg border border-neutral-800 text-[11px]">
            <button
              type="button"
              onClick={() => setDeviceMode('full')}
              className={`px-2 py-0.5 rounded transition-all ${
                deviceMode === 'full'
                  ? 'bg-neutral-800 text-emerald-400 font-semibold'
                  : 'text-neutral-400 hover:text-neutral-200'
              }`}
              title="Full width (Desktop / Laptop)"
            >
              🖥️ Full
            </button>
            <button
              type="button"
              onClick={() => setDeviceMode('tablet')}
              className={`px-2 py-0.5 rounded transition-all hidden md:inline ${
                deviceMode === 'tablet'
                  ? 'bg-neutral-800 text-emerald-400 font-semibold'
                  : 'text-neutral-400 hover:text-neutral-200'
              }`}
              title="Tablet view (768px)"
            >
              💻 Tablet
            </button>
            <button
              type="button"
              onClick={() => setDeviceMode('mobile')}
              className={`px-2 py-0.5 rounded transition-all hidden sm:inline ${
                deviceMode === 'mobile'
                  ? 'bg-neutral-800 text-emerald-400 font-semibold'
                  : 'text-neutral-400 hover:text-neutral-200'
              }`}
              title="Mobile view (390px)"
            >
              📱 Mobile
            </button>
          </div>
        </div>

        {/* URL Input Bar */}
        <div className="flex items-center gap-1 flex-1 max-w-xl mx-1">
          <button
            type="button"
            onClick={() => setIframeKey((k) => k + 1)}
            className="p-1.5 text-neutral-400 hover:text-neutral-100 bg-neutral-800/80 rounded-lg text-xs"
            title="Reload frame"
          >
            🔄
          </button>
          <input
            type="text"
            value={targetUrl}
            onChange={(e) => setTargetUrl(e.target.value)}
            placeholder="http://localhost:3000"
            className="w-full bg-neutral-950 border border-neutral-800 rounded-lg px-2.5 py-1 text-xs text-neutral-200 font-mono focus:outline-none focus:border-emerald-500"
          />
        </div>

        {/* Action Controls */}
        <div className="flex items-center gap-1.5 shrink-0">
          {/* Full Screen Toggle */}
          <button
            type="button"
            onClick={() => setIsFullScreen(!isFullScreen)}
            className={`px-2 py-1 rounded-lg text-xs font-medium border transition-all ${
              isFullScreen
                ? 'bg-emerald-950 text-emerald-300 border-emerald-800'
                : 'bg-neutral-800 hover:bg-neutral-700 text-neutral-300 border-neutral-700'
            }`}
            title={isFullScreen ? 'Exit Full Screen' : 'Full Screen Browser'}
          >
            {isFullScreen ? '↙ Exit Full' : '⤢ Full View'}
          </button>

          {/* Open in separate browser window */}
          <a
            href={targetUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="p-1.5 text-neutral-400 hover:text-neutral-100 bg-neutral-800 rounded-lg text-xs"
            title="Open in new browser tab"
          >
            ↗
          </a>

          {onClose && (
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 text-neutral-400 hover:text-neutral-100 bg-neutral-800 rounded-lg text-xs"
              title="Close Browser View"
            >
              ✕
            </button>
          )}
        </div>
      </div>

      {/* Frame Container */}
      <div className="flex-1 bg-neutral-950 relative flex items-center justify-center overflow-auto p-1">
        <div
          className={`h-full transition-all duration-200 relative ${
            deviceMode === 'mobile'
              ? 'w-[390px] max-w-full rounded-2xl border-4 border-neutral-800 shadow-2xl overflow-hidden my-auto'
              : deviceMode === 'tablet'
              ? 'w-[768px] max-w-full rounded-xl border-4 border-neutral-800 shadow-2xl overflow-hidden my-auto'
              : 'w-full h-full'
          }`}
        >
          <iframe
            key={iframeKey}
            src={targetUrl}
            className="w-full h-full border-none bg-white"
            title="App Preview"
            sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-modals"
          />
        </div>
      </div>
    </div>
  );
}
