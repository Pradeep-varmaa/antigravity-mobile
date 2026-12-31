'use client';

import React, { useState, useEffect, useRef } from 'react';
import { AgyWebSocketClient } from '@/lib/ws-client';
import {
  isPushEnabled,
  pushUnavailableReason,
  sendTestPush,
  subscribeToPush,
  unsubscribeFromPush,
} from '@/lib/push';
import {
  ProjectSummary,
  SessionInfo,
  SessionStatus,
  ChatMessage,
  ServerEvent,
} from '../../packages/protocol/src';
import { SessionTabs } from '@/components/SessionTabs';
import { TerminalView } from '@/components/TerminalView';
import { ChatView } from '@/components/ChatView';
import { KeyBar } from '@/components/KeyBar';
import { Composer } from '@/components/Composer';
import { ActionBanner } from '@/components/ActionBanner';
import { ProjectPicker } from '@/components/ProjectPicker';
import { ChangesPanel } from '@/components/ChangesPanel';
import { PreviewPanel } from '@/components/PreviewPanel';
import { LoginModal } from '@/components/LoginModal';
import { HistoryModal } from '@/components/HistoryModal';
import { InstallPwaBanner } from '@/components/InstallPwaBanner';

type ViewMode = 'terminal' | 'chat' | 'changes' | 'preview' | 'projects';
type Theme = 'midnight' | 'dark' | 'sky-blue-light' | 'smoke-white';

const THEME_META: Record<Theme, { label: string; icon: string; color: string }> = {
  midnight: { label: 'Midnight Cyan', icon: '🌌', color: '#0b1120' },
  dark: { label: 'Dark', icon: '🌙', color: '#09090b' },
  'sky-blue-light': { label: 'Sky Blue Light', icon: '💎', color: '#f0f9ff' },
  'smoke-white': { label: 'Smoke White', icon: '🎨', color: '#f5f5f5' },
};

const THEME_ORDER: Theme[] = ['midnight', 'dark', 'sky-blue-light', 'smoke-white'];

function isValidTheme(value: string | null): value is Theme {
  return value === 'midnight' || value === 'dark' || value === 'sky-blue-light' || value === 'smoke-white';
}

export default function Home() {
  const [client, setClient] = useState<AgyWebSocketClient | null>(null);
  const [isConnected, setIsConnected] = useState(false);
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [userEmail, setUserEmail] = useState('');
  const [serverUrl, setServerUrl] = useState('');
  const [showUrlModal, setShowUrlModal] = useState(false);
  const [showHistoryModal, setShowHistoryModal] = useState(false);
  const [inputUrl, setInputUrl] = useState('');
  const [pushEnabled, setPushEnabled] = useState(false);
  const [pushToast, setPushToast] = useState('');
  const [theme, setTheme] = useState<Theme>('midnight');

  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [sessions, setSessions] = useState<SessionInfo[]>([]);
  const [activeSessionId, setActiveSessionId] = useState<string>('');
  const [viewMode, setViewMode] = useState<ViewMode>('terminal');
  const [isScanning, setIsScanning] = useState(false);
  const [isSplitView, setIsSplitView] = useState(false);

  // Per-session state
  const [terminalOutputs, setTerminalOutputs] = useState<Record<string, string>>({});
  const [chatMessages, setChatMessages] = useState<Record<string, ChatMessage[]>>({});
  const [sessionStatuses, setSessionStatuses] = useState<Record<string, SessionStatus>>({});
  const [waitingPrompts, setWaitingPrompts] = useState<Record<string, { text: string; approvalId?: string }>>({});

  const clientRef = useRef<AgyWebSocketClient | null>(null);
  const killedIdsRef = useRef<Set<string>>(new Set());
  // Mirrors activeSessionId for socket handlers, which would otherwise see a stale value
  const activeSessionIdRef = useRef('');

  const selectSession = (id: string) => {
    activeSessionIdRef.current = id;
    setActiveSessionId(id);
    if (id) clientRef.current?.attachSession(id);
  };

  const resetSignedInState = () => {
    setIsAuthenticated(false);
    setUserEmail('');
    selectSession('');
    setSessions([]);
    setTerminalOutputs({});
    setChatMessages({});
    setSessionStatuses({});
    setWaitingPrompts({});
  };

  const applyTheme = (next: Theme) => {
    setTheme(next);
    if (typeof window !== 'undefined') {
      localStorage.setItem('agy_theme', next);
      localStorage.setItem('agy_theme_v', '2');
      document.documentElement.setAttribute('data-theme', next);
      const meta = document.querySelector('meta[name="theme-color"]');
      if (meta) {
        meta.setAttribute('content', THEME_META[next].color);
      }
    }
  };

  useEffect(() => {
    // Check for token in URL query (e.g. from quick login QR / link)
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      const urlToken = params.get('token');
      if (urlToken) {
        localStorage.setItem('agy_auth_token', urlToken);
      }
      // A tapped notification opens /?session=<id>; it is attached once connected
      const urlSession = params.get('session');
      if (urlSession) selectSession(urlSession);
      if (urlToken || urlSession) {
        window.history.replaceState({}, '', window.location.pathname);
      }

      const storedToken = localStorage.getItem('agy_auth_token');
      const storedEmail = localStorage.getItem('agy_auth_email') || 'developer@local';
      if (storedToken) {
        setIsAuthenticated(true);
        setUserEmail(storedEmail);
      }

      // Restore saved theme (defaulting to midnight; migrate v1 auto-default once)
      const themeVersion = localStorage.getItem('agy_theme_v');
      const savedTheme = localStorage.getItem('agy_theme');
      const validTheme: Theme =
        themeVersion === '2' && isValidTheme(savedTheme) ? savedTheme : 'midnight';
      localStorage.setItem('agy_theme_v', '2');
      applyTheme(validTheme);
    }

    const wsClient = new AgyWebSocketClient();
    clientRef.current = wsClient;
    setClient(wsClient);
    setServerUrl(wsClient.url);
    setInputUrl(wsClient.url);

    const unsubStatus = wsClient.onStatusChange((connected, url) => {
      setIsConnected(connected);
      setServerUrl(url);
      // A new connection starts unattached: resume the session on screen
      if (connected && activeSessionIdRef.current) {
        wsClient.attachSession(activeSessionIdRef.current);
      }
      // Renew this device's push subscription in case the server's key changed
      if (connected && isPushEnabled() && !pushUnavailableReason()) {
        subscribeToPush(url.replace(/^ws/, 'http'), localStorage.getItem('agy_auth_token') || '')
          .then(() => setPushEnabled(true))
          .catch((err) => console.warn('Could not renew push alerts:', err));
      }
    });

    // Sent by the service worker when a notification is tapped while the app is open
    const onWorkerMessage = (e: MessageEvent) => {
      if (e.data?.type === 'open-session' && e.data.sessionId) {
        selectSession(e.data.sessionId);
        setViewMode('terminal');
      }
    };
    navigator.serviceWorker?.addEventListener('message', onWorkerMessage);

    const unsubAuth = wsClient.onAuthExpired(resetSignedInState);

    const unsubscribe = wsClient.subscribe((event: ServerEvent) => {
      handleServerEvent(event);
    });

    wsClient.connect();

    return () => {
      unsubStatus();
      unsubAuth();
      navigator.serviceWorker?.removeEventListener('message', onWorkerMessage);
      unsubscribe();
      wsClient.close();
    };
  }, []);

  const handleServerEvent = (event: ServerEvent) => {
    switch (event.type) {
      case 'projects_list': {
        setProjects(event.projects);
        setIsScanning(false);
        break;
      }

      case 'session_list': {
        const filtered = event.sessions.filter((s) => !killedIdsRef.current.has(s.id));
        setSessions(filtered);
        // Keep the current session; choose one only if there is none or it was removed
        if (!filtered.some((s) => s.id === activeSessionIdRef.current)) {
          const latest = [...filtered].sort((a, b) => b.lastActiveAt - a.lastActiveAt)[0];
          selectSession(latest?.id ?? '');
        }
        break;
      }

      case 'session_created': {
        setSessions((prev) => [event.session, ...prev.filter((s) => s.id !== event.session.id)]);
        selectSession(event.session.id);
        setViewMode('terminal');
        break;
      }

      case 'output': {
        setTerminalOutputs((prev) => ({
          ...prev,
          [event.sessionId]: (prev[event.sessionId] || '') + event.data,
        }));
        break;
      }

      case 'status': {
        setSessionStatuses((prev) => ({
          ...prev,
          [event.sessionId]: event.state,
        }));

        if (event.state === 'waiting' && event.prompt) {
          setWaitingPrompts((prev) => ({
            ...prev,
            [event.sessionId]: {
              text: event.prompt || 'Confirmation required',
              approvalId: event.approvalId,
            },
          }));

          // Only when the tab is in the background and push alerts are not already covering it
          if (document.hidden && !isPushEnabled() && 'Notification' in window && Notification.permission === 'granted') {
            try {
              new Notification('⚠️ agy Action Required', {
                body: event.prompt || 'The agent needs your approval to proceed.',
                icon: '/globe.svg',
              });
            } catch {}
          }
        } else if (event.state !== 'waiting') {
          setWaitingPrompts((prev) => {
            const next = { ...prev };
            delete next[event.sessionId];
            return next;
          });
        }
        break;
      }

      case 'message': {
        // Theme phrases apply to new replies only, not to replayed history
        const isNewReply =
          event.message.role === 'assistant' && Date.now() - event.message.timestamp < 10_000;
        const content = isNewReply ? event.message.content.toLowerCase() : '';
        if (content.includes('midnight')) {
          applyTheme('midnight');
        } else if (content.includes('sky blue light') || content.includes('sky-blue-light') || content.includes('skyblue')) {
          applyTheme('sky-blue-light');
        } else if (content.includes('smoke white') || content.includes('smoke-white')) {
          applyTheme('smoke-white');
        } else if (content.includes('dark theme') || content.includes('dark mode')) {
          applyTheme('dark');
        }
        setChatMessages((prev) => ({
          ...prev,
          [event.sessionId]: [...(prev[event.sessionId] || []), event.message],
        }));
        break;
      }

      case 'preview_ready': {
        setSessions((prev) =>
          prev.map((s) => (s.id === event.sessionId ? { ...s, previewUrl: event.url } : s))
        );
        break;
      }
    }
  };

  const getHttpBase = () =>
    serverUrl ? serverUrl.replace(/^ws/, 'http') : `http://${window.location.hostname}:3003`;

  const showToast = (text: string) => {
    setPushToast(text);
    setTimeout(() => setPushToast(''), 5000);
  };

  // Turns push alerts on or off for this device
  const handlePushToggle = async () => {
    const reason = pushUnavailableReason();
    if (reason) return showToast(reason);

    const token = localStorage.getItem('agy_auth_token') || '';
    try {
      if (pushEnabled) {
        setPushEnabled(false);
        await unsubscribeFromPush(getHttpBase(), token);
        return showToast('Push alerts are off for this device');
      }
      if ((await Notification.requestPermission()) !== 'granted') {
        return showToast('Notifications are blocked. Allow them in your browser settings.');
      }
      await subscribeToPush(getHttpBase(), token);
      setPushEnabled(true);
      showToast('🔔 Push alerts are on. Sending a test...');
      await sendTestPush(getHttpBase(), token);
    } catch (err) {
      console.error('Push toggle failed:', err);
      showToast(`Push error: ${err instanceof Error ? err.message : 'Check connection'}`);
    }
  };

  const toggleTheme = () => {
    const idx = THEME_ORDER.indexOf(theme);
    const next = THEME_ORDER[(idx + 1) % THEME_ORDER.length];
    applyTheme(next);
  };

  // Switch session
  const handleSelectSession = (id: string) => {
    selectSession(id);
    if (viewMode === 'projects') {
      setViewMode('terminal');
    }
  };

  // Exit & kill session
  const handleKillSession = (id: string) => {
    killedIdsRef.current.add(id);
    clientRef.current?.send({ type: 'kill_session', sessionId: id });
    if (typeof window !== 'undefined') {
      const token = localStorage.getItem('agy_auth_token') || '';
      const httpBase = serverUrl
        ? serverUrl.replace(/^ws/, 'http')
        : `http://${window.location.hostname}:3003`;
      fetch(`${httpBase}/api/sessions/kill?token=${encodeURIComponent(token)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId: id }),
      }).catch(() => {});
    }
    const remaining = sessions.filter((s) => s.id !== id);
    setSessions(remaining);
    setTerminalOutputs((prev) => {
      const next = { ...prev };
      delete next[id];
      return next;
    });
    setChatMessages((prev) => {
      const next = { ...prev };
      delete next[id];
      return next;
    });
    setSessionStatuses((prev) => {
      const next = { ...prev };
      delete next[id];
      return next;
    });
    setWaitingPrompts((prev) => {
      const next = { ...prev };
      delete next[id];
      return next;
    });
    if (activeSessionId === id) {
      if (remaining.length > 0) {
        selectSession(remaining[0].id);
      } else {
        selectSession('');
        setViewMode('projects');
      }
    }
  };

  // Launch session from project card
  const handleLaunchProject = (proj: ProjectSummary) => {
    clientRef.current?.createSession(proj.id, proj.path, `${proj.name} agy`);
  };

  // User input handlers
  const handleSendPrompt = (prompt: string) => {
    if (!activeSessionId) return;

    // Direct dynamic theme switching if prompt requests theme changes
    const lower = prompt.toLowerCase();
    if (lower.includes('midnight')) {
      applyTheme('midnight');
    } else if (lower.includes('skyblue') || lower.includes('sky blue') || (lower.includes('sky') && lower.includes('blue'))) {
      applyTheme('sky-blue-light');
    } else if (lower.includes('smoke white') || lower.includes('smokewhite')) {
      applyTheme('smoke-white');
    } else if (lower.includes('dark theme') || lower.includes('dark mode')) {
      applyTheme('dark');
    }

    // The server sends the prompt back as a chat message, so it is not added here
    clientRef.current?.send({
      type: 'prompt',
      sessionId: activeSessionId,
      text: prompt,
    });
  };

  const handleSendKey = (key: 'ctrl_c' | 'esc' | 'tab' | 'up' | 'down' | 'enter') => {
    if (!activeSessionId) return;
    clientRef.current?.send({
      type: 'key',
      sessionId: activeSessionId,
      key,
    });
  };

  const handleApprove = (choice: 'y' | 'n') => {
    if (!activeSessionId) return;
    clientRef.current?.send({
      type: 'approve',
      sessionId: activeSessionId,
      choice,
      approvalId: waitingPrompts[activeSessionId]?.approvalId,
    });
  };

  const handleLoginSuccess = (token: string, email: string) => {
    setIsAuthenticated(true);
    setUserEmail(email);
    clientRef.current?.connect(token);
  };

  // Signs out on this device only. Sessions keep running; closing a tab deletes one.
  const handleSignOut = () => {
    if (isPushEnabled()) {
      // A signed-out device must not keep receiving the agent's commands
      setPushEnabled(false);
      unsubscribeFromPush(getHttpBase(), localStorage.getItem('agy_auth_token') || '').catch(() => {});
    }
    resetSignedInState();
    clientRef.current?.clearAuth();
  };

  const handleSaveUrl = (e: React.FormEvent) => {
    e.preventDefault();
    if (!inputUrl) return;
    clientRef.current?.setServerUrl(inputUrl);
    setShowUrlModal(false);
  };

  const currentStatus = activeSessionId ? sessionStatuses[activeSessionId] || 'idle' : 'idle';
  const currentPrompt = activeSessionId ? waitingPrompts[activeSessionId]?.text : undefined;
  const currentOutput = activeSessionId ? terminalOutputs[activeSessionId] || '' : '';
  const currentMessages = activeSessionId ? chatMessages[activeSessionId] || [] : [];
  const activeSession = sessions.find((s) => s.id === activeSessionId);

  // If not logged in, show the Login Screen
  if (!isAuthenticated) {
    return (
      <LoginModal
        serverUrl={serverUrl}
        onLoginSuccess={handleLoginSuccess}
      />
    );
  }

  return (
    <div className="app-shell flex flex-col w-full bg-neutral-950 text-neutral-100 overflow-hidden font-sans">
      {/* Top Navbar */}
      <header className="mobile-header flex items-center justify-between px-3 py-2 bg-neutral-900 border-b border-neutral-800 shrink-0 select-none gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <span className="text-sm sm:text-base font-bold tracking-tight bg-gradient-to-r from-emerald-400 to-teal-300 bg-clip-text text-transparent shrink-0">
            agy
          </span>

          <button
            onClick={() => setShowUrlModal(true)}
            className={`flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[10px] font-mono border transition-all shrink-0 ${
              isConnected
                ? 'bg-emerald-950/60 text-emerald-400 border-emerald-800/60'
                : 'bg-amber-950/60 text-amber-400 border-amber-800/60 hover:bg-amber-900/60'
            }`}
            title="Click to configure backend WebSocket URL"
          >
            <span
              className={`w-1.5 h-1.5 rounded-full ${
                isConnected ? 'bg-emerald-400' : 'bg-amber-400 animate-pulse'
              }`}
            />
            <span className="hidden xs:inline">{isConnected ? 'Online' : 'Offline'}</span>
          </button>
        </div>

        {/* View Switchers & Sign Out */}
        <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
          {/* Laptop Split View Toggle */}
          {activeSessionId && viewMode !== 'projects' && (
            <button
              type="button"
              onClick={() => setIsSplitView(!isSplitView)}
              className={`hidden md:inline px-2.5 py-1 rounded-lg text-xs font-medium border transition-all ${
                isSplitView
                  ? 'bg-emerald-950 text-emerald-300 border-emerald-800/80 font-semibold'
                  : 'bg-neutral-800 text-neutral-400 hover:text-neutral-200 border-neutral-700'
              }`}
              title="Toggle Side-by-Side Terminal & Live Browser View"
            >
              ⚡ Split View
            </button>
          )}

          <div className="flex items-center gap-0.5 sm:gap-1 bg-neutral-950 p-0.5 sm:p-1 rounded-xl border border-neutral-800 text-[11px] sm:text-xs">
            <button
              type="button"
              onClick={() => setViewMode('terminal')}
              className={`px-1.5 sm:px-2.5 py-1 rounded-lg transition-all ${
                viewMode === 'terminal'
                  ? 'bg-neutral-800 text-neutral-100 font-semibold shadow-sm'
                  : 'text-neutral-400 hover:text-neutral-200'
              }`}
            >
              <span className="hidden sm:inline">Terminal</span>
              <span className="sm:hidden inline">Term</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode('chat')}
              className={`px-1.5 sm:px-2.5 py-1 rounded-lg transition-all ${
                viewMode === 'chat'
                  ? 'bg-neutral-800 text-neutral-100 font-semibold shadow-sm'
                  : 'text-neutral-400 hover:text-neutral-200'
              }`}
            >
              Chat
            </button>
            <button
              type="button"
              onClick={() => setViewMode('changes')}
              className={`px-1.5 sm:px-2.5 py-1 rounded-lg transition-all ${
                viewMode === 'changes'
                  ? 'bg-neutral-800 text-neutral-100 font-semibold shadow-sm'
                  : 'text-neutral-400 hover:text-neutral-200'
              }`}
              title="Review uncommitted changes in this project"
            >
              <span className="hidden sm:inline">Changes</span>
              <span className="sm:hidden inline">Diff</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode('preview')}
              className={`px-1.5 sm:px-2.5 py-1 rounded-lg transition-all ${
                viewMode === 'preview'
                  ? 'bg-emerald-950 text-emerald-300 font-semibold border border-emerald-800/80'
                  : 'text-neutral-400 hover:text-neutral-200'
              }`}
              title="Open Full View Browser"
            >
              <span className="hidden sm:inline">🌐 Browser</span>
              <span className="sm:hidden inline">Web</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode('projects')}
              className={`px-1.5 sm:px-2.5 py-1 rounded-lg transition-all ${
                viewMode === 'projects'
                  ? 'bg-neutral-800 text-neutral-100 font-semibold shadow-sm'
                  : 'text-neutral-400 hover:text-neutral-200'
              }`}
            >
              <span className="hidden sm:inline">Projects</span>
              <span className="sm:hidden inline">Proj</span>
            </button>
          </div>

          {/* Theme Toggle Button (Midnight / Dark / Sky Blue Light / Smoke White) */}
          <button
            type="button"
            onClick={toggleTheme}
            className="p-1 sm:p-1.5 text-xs text-neutral-400 hover:text-neutral-100 bg-neutral-800/80 hover:bg-neutral-700/80 border border-neutral-700/80 rounded-lg transition-colors shrink-0"
            title={`Theme: ${THEME_META[theme].label} (click to cycle)`}
          >
            {THEME_META[theme].icon}
          </button>

          {/* History Search Button (visible on sm+) */}
          <button
            type="button"
            onClick={() => setShowHistoryModal(true)}
            className="hidden sm:inline-flex p-1.5 text-xs text-neutral-400 hover:text-neutral-100 bg-neutral-800/80 hover:bg-neutral-700/80 border border-neutral-700/80 rounded-lg transition-colors shrink-0"
            title="Search past sessions & SQLite logs"
          >
            🔍
          </button>

          {/* Web Push Notification Toggle Button */}
          <button
            type="button"
            onClick={handlePushToggle}
            className={`inline-flex p-1 sm:p-1.5 text-xs rounded-lg border transition-all shrink-0 ${
              pushEnabled
                ? 'bg-emerald-950 text-emerald-400 border-emerald-800'
                : 'text-neutral-400 hover:text-neutral-100 bg-neutral-800/80 hover:bg-neutral-700/80 border-neutral-700/80'
            }`}
            title={pushEnabled ? 'Push alerts are on (tap to turn off)' : 'Turn on push alerts for approvals'}
          >
            🔔
          </button>

          {/* Always Visible Red Sign Out Button */}
          <button
            type="button"
            onClick={handleSignOut}
            className="flex items-center gap-1 px-2 sm:px-2.5 py-1 text-xs font-semibold text-red-300 hover:text-red-100 bg-red-950/90 hover:bg-red-900 border border-red-800/80 rounded-lg active:scale-95 transition-all shadow-sm shrink-0"
            title="Sign out (sessions keep running)"
            aria-label="Sign out"
          >
            <svg
              xmlns="http://www.w3.org/2000/svg"
              viewBox="0 0 20 20"
              fill="currentColor"
              className="w-3.5 h-3.5 shrink-0"
            >
              <path
                fillRule="evenodd"
                d="M3 4.25A2.25 2.25 0 0 1 5.25 2h5.5A2.25 2.25 0 0 1 13 4.25v2a.75.75 0 0 1-1.5 0v-2a.75.75 0 0 0-.75-.75h-5.5a.75.75 0 0 0-.75.75v11.5c0 .414.336.75.75.75h5.5a.75.75 0 0 0 .75-.75v-2a.75.75 0 0 1 1.5 0v2A2.25 2.25 0 0 1 10.75 18h-5.5A2.25 2.25 0 0 1 3 15.75V4.25Z"
                clipRule="evenodd"
              />
              <path
                fillRule="evenodd"
                d="M19 10a.75.75 0 0 0-.75-.75H8.704l2.47-2.47a.75.75 0 1 0-1.06-1.06l-3.75 3.75a.75.75 0 0 0 0 1.06l3.75 3.75a.75.75 0 1 0 1.06-1.06l-2.47-2.47H18.25A.75.75 0 0 0 19 10Z"
                clipRule="evenodd"
              />
            </svg>
            <span className="hidden sm:inline text-xs">Exit</span>
          </button>
        </div>
      </header>

      {/* Push Notification Feedback Banner */}
      {pushToast && (
        <div className="px-3.5 py-1.5 bg-emerald-950/90 border-b border-emerald-800/80 text-xs text-emerald-300 text-center font-medium animate-in fade-in flex items-center justify-center gap-2">
          <span>{pushToast}</span>
        </div>
      )}

      {/* PWA Install Banner */}
      <InstallPwaBanner />

      {/* Disconnected Warning Alert */}
      {!isConnected && (
        <div className="px-3.5 py-2 bg-amber-950/80 border-b border-amber-800/50 flex items-center justify-between text-xs text-amber-200 gap-2">
          <div className="flex items-center gap-2 truncate">
            <span className="shrink-0 text-sm">⚠️</span>
            <span className="truncate">
              Backend not reached at <code className="font-mono text-amber-300">{serverUrl}</code>. Make sure{' '}
              <code className="font-mono text-amber-300">npm run server</code> is running.
            </span>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              onClick={() => clientRef.current?.reconnect()}
              className="px-2 py-0.5 rounded bg-amber-900 hover:bg-amber-800 text-amber-100 text-[11px] font-medium"
            >
              Retry
            </button>
            <button
              onClick={() => setShowUrlModal(true)}
              className="px-2 py-0.5 rounded bg-neutral-800 hover:bg-neutral-700 text-neutral-200 text-[11px] font-medium"
            >
              Change IP
            </button>
          </div>
        </div>
      )}

      {/* Session Tabs Bar */}
      {sessions.length > 0 && viewMode !== 'projects' && (
        <SessionTabs
          sessions={sessions}
          activeSessionId={activeSessionId}
          onSelectSession={handleSelectSession}
          onNewSession={() => setViewMode('projects')}
          onKillSession={handleKillSession}
        />
      )}

      {/* Main View Area */}
      <main className="flex-1 relative flex flex-col overflow-hidden min-h-0">
        {viewMode === 'projects' ? (
          <ProjectPicker
            projects={projects}
            onSelectProject={handleLaunchProject}
            onRefresh={() => {
              setIsScanning(true);
              client?.listProjects(true);
            }}
            isLoading={isScanning}
            onSignOut={handleSignOut}
          />
        ) : !activeSessionId ? (
          <div className="flex-1 flex flex-col items-center justify-center p-6 text-center">
            <div className="w-12 h-12 rounded-2xl bg-neutral-900 border border-neutral-800 flex items-center justify-center text-2xl mb-3">
              📱
            </div>
            <h3 className="text-base font-semibold text-neutral-200 mb-1">No Active Session</h3>
            <p className="text-xs text-neutral-400 max-w-xs mb-4">
              Select or scan for projects on your local computer to start interacting with the agy agent.
            </p>
            <button
              onClick={() => setViewMode('projects')}
              className="px-4 py-2 bg-emerald-500 hover:bg-emerald-400 text-neutral-950 font-medium rounded-xl text-xs active:scale-95 transition-all shadow-md shadow-emerald-500/20"
            >
              Browse Local PC Projects
            </button>
          </div>
        ) : viewMode === 'changes' ? (
          <ChangesPanel
            key={activeSessionId}
            sessionId={activeSessionId}
            serverUrl={getHttpBase()}
            token={localStorage.getItem('agy_auth_token') || ''}
            status={currentStatus}
          />
        ) : isSplitView ? (
          /* Laptop Split Screen: Left = Terminal/Chat, Right = Full Live Browser */
          <div className="flex-1 flex flex-row overflow-hidden">
            <div className="w-1/2 flex flex-col h-full overflow-hidden border-r border-neutral-800">
              {viewMode === 'chat' ? (
                <ChatView messages={currentMessages} status={currentStatus} />
              ) : (
                <TerminalView output={currentOutput} status={currentStatus} />
              )}
            </div>
            <div className="w-1/2 flex flex-col h-full overflow-hidden">
              <PreviewPanel
                url={activeSession?.previewUrl}
                onClose={() => setIsSplitView(false)}
                isSplitView={true}
              />
            </div>
          </div>
        ) : viewMode === 'terminal' ? (
          <TerminalView output={currentOutput} status={currentStatus} />
        ) : viewMode === 'chat' ? (
          <ChatView messages={currentMessages} status={currentStatus} />
        ) : (
          /* Full View Browser on mobile & laptop */
          <PreviewPanel url={activeSession?.previewUrl} />
        )}
      </main>

      {/* Floating Action Banner on Waiting/Approval */}
      {currentStatus === 'waiting' && activeSessionId && viewMode !== 'projects' && (
        <ActionBanner
          prompt={currentPrompt}
          onApprove={() => handleApprove('y')}
          onReject={() => handleApprove('n')}
        />
      )}

      {/* Virtual Terminal KeyBar for Mobile Ergonomics */}
      {activeSessionId && (viewMode === 'terminal' || isSplitView) && (
        <KeyBar
          onSendKey={handleSendKey}
          onClearTerminal={() => {
            if (activeSessionId) {
              setTerminalOutputs((prev) => ({ ...prev, [activeSessionId]: '' }));
            }
          }}
        />
      )}

      {/* Bottom Composer Input */}
      {activeSessionId && (viewMode !== 'preview' || isSplitView) && viewMode !== 'projects' && (
        <Composer
          onSendPrompt={handleSendPrompt}
          disabled={!isConnected || currentStatus === 'stopped'}
          placeholder={
            !isConnected
              ? 'Offline. Reconnecting...'
              : currentStatus === 'waiting'
              ? 'Agent waiting for input/approval...'
              : 'Ask agy bot (or type !command for shell)...'
          }
        />
      )}

      {/* Server URL Settings Modal */}
      {showUrlModal && (
        <div
          className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4 overflow-y-auto"
          style={{ top: 'var(--app-offset-top, 0px)', height: 'var(--app-height, 100dvh)' }}
        >
          <form
            onSubmit={handleSaveUrl}
            className="w-full max-w-sm bg-neutral-900 border border-neutral-800 rounded-2xl p-4 space-y-3 my-auto"
          >
            <h3 className="text-sm font-bold text-neutral-100">Configure Backend Server URL</h3>
            <p className="text-xs text-neutral-400">
              When accessing from a phone, enter your PC local IP (e.g. <code>ws://192.168.1.47:3003</code>).
            </p>
            <input
              type="text"
              value={inputUrl}
              onChange={(e) => setInputUrl(e.target.value)}
              placeholder="ws://localhost:3003"
              className="w-full bg-neutral-950 border border-neutral-800 rounded-xl px-3 py-2 text-base sm:text-sm font-mono text-neutral-100 focus:outline-none focus:border-emerald-500"
            />
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setShowUrlModal(false)}
                className="px-3 py-1.5 text-xs text-neutral-400 hover:text-neutral-200"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-1.5 text-xs font-medium bg-emerald-500 hover:bg-emerald-400 text-neutral-950 rounded-xl"
              >
                Save & Connect
              </button>
            </div>
          </form>
        </div>
      )}

      {/* History & Logs Search Modal */}
      <HistoryModal
        isOpen={showHistoryModal}
        onClose={() => setShowHistoryModal(false)}
        onSelectSession={handleSelectSession}
        serverUrl={serverUrl ? serverUrl.replace(/^ws/, 'http') : ''}
        token={typeof window !== 'undefined' ? localStorage.getItem('agy_auth_token') || '' : ''}
      />
    </div>
  );
}
