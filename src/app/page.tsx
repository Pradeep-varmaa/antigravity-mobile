'use client';

import React, { useState, useEffect, useRef } from 'react';
import { AgyWebSocketClient } from '@/lib/ws-client';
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
import { PreviewPanel } from '@/components/PreviewPanel';
import { LoginModal } from '@/components/LoginModal';
import { HistoryModal } from '@/components/HistoryModal';
import { InstallPwaBanner } from '@/components/InstallPwaBanner';

type ViewMode = 'terminal' | 'chat' | 'preview' | 'projects';
type Theme = 'smoke-white' | 'dark' | 'sky-blue-light';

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
  const [theme, setTheme] = useState<Theme>('smoke-white');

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
  const [waitingPrompts, setWaitingPrompts] = useState<Record<string, string>>({});

  const clientRef = useRef<AgyWebSocketClient | null>(null);

  useEffect(() => {
    // Check for token in URL query (e.g. from quick login QR / link)
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      const urlToken = params.get('token');
      if (urlToken) {
        localStorage.setItem('agy_auth_token', urlToken);
        window.history.replaceState({}, '', window.location.pathname);
      }

      const storedToken = localStorage.getItem('agy_auth_token');
      const storedEmail = localStorage.getItem('agy_auth_email') || 'developer@local';
      if (storedToken) {
        setIsAuthenticated(true);
        setUserEmail(storedEmail);
      }

      // Restore saved theme (defaulting to smoke-white)
      const savedTheme = (localStorage.getItem('agy_theme') as Theme) || 'smoke-white';
      const validTheme: Theme =
        savedTheme === 'sky-blue-light' || savedTheme === 'dark' || savedTheme === 'smoke-white'
          ? savedTheme
          : 'smoke-white';
      setTheme(validTheme);
      localStorage.setItem('agy_theme', validTheme);
      document.documentElement.setAttribute('data-theme', validTheme);
    }

    const wsClient = new AgyWebSocketClient();
    clientRef.current = wsClient;
    setClient(wsClient);
    setServerUrl(wsClient.url);
    setInputUrl(wsClient.url);

    const unsubStatus = wsClient.onStatusChange((connected, url) => {
      setIsConnected(connected);
      setServerUrl(url);
    });

    const unsubscribe = wsClient.subscribe((event: ServerEvent) => {
      handleServerEvent(event);
    });

    if (typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'default') {
      Notification.requestPermission().catch(() => {});
    }

    wsClient.connect();

    return () => {
      unsubStatus();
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
        setSessions(event.sessions);
        if (event.sessions.length > 0 && !activeSessionId) {
          const first = event.sessions[0];
          setActiveSessionId(first.id);
          clientRef.current?.attachSession(first.id);
        }
        break;
      }

      case 'session_created': {
        setSessions((prev) => [event.session, ...prev.filter((s) => s.id !== event.session.id)]);
        setActiveSessionId(event.session.id);
        clientRef.current?.attachSession(event.session.id);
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
            [event.sessionId]: event.prompt || 'Confirmation required',
          }));

          if (typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'granted') {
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
        const content = event.message.content.toLowerCase();
        if (content.includes('sky blue light') || content.includes('sky-blue-light') || content.includes('skyblue')) {
          setTheme('sky-blue-light');
          if (typeof window !== 'undefined') {
            localStorage.setItem('agy_theme', 'sky-blue-light');
            document.documentElement.setAttribute('data-theme', 'sky-blue-light');
          }
        } else if (content.includes('smoke white') || content.includes('smoke-white')) {
          setTheme('smoke-white');
          if (typeof window !== 'undefined') {
            localStorage.setItem('agy_theme', 'smoke-white');
            document.documentElement.setAttribute('data-theme', 'smoke-white');
          }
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

  // Push notification handler
  const handlePushToggle = async () => {
    if (typeof window === 'undefined') return;

    if (!('Notification' in window) || !('serviceWorker' in navigator)) {
      setPushToast('Push notifications not supported on this browser');
      setTimeout(() => setPushToast(''), 3000);
      return;
    }

    try {
      const permission = await Notification.requestPermission();
      if (permission !== 'granted') {
        setPushToast('Notification permission was denied');
        setTimeout(() => setPushToast(''), 3000);
        return;
      }

      const token = localStorage.getItem('agy_auth_token') || '';
      const httpBase = serverUrl
        ? serverUrl.replace(/^ws/, 'http')
        : `http://${window.location.hostname}:4040`;

      // Fetch VAPID public key
      const keyRes = await fetch(`${httpBase}/api/notify/vapid-key?token=${encodeURIComponent(token)}`);
      if (!keyRes.ok) throw new Error('Failed to retrieve VAPID key');
      const { publicKey } = await keyRes.json();

      const registration = await navigator.serviceWorker.ready;
      let subscription = await registration.pushManager.getSubscription();
      if (!subscription) {
        subscription = await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: publicKey,
        });
      }

      // Send to server
      await fetch(`${httpBase}/api/notify/subscribe?token=${encodeURIComponent(token)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(subscription),
      });

      setPushEnabled(true);
      setPushToast('🔔 Push alerts activated for [y/N] approvals!');
      setTimeout(() => setPushToast(''), 3500);

      // Trigger test alert
      fetch(`${httpBase}/api/notify/test?token=${encodeURIComponent(token)}`, { method: 'POST' }).catch(() => {});
    } catch (err: any) {
      console.error('Push subscription failed:', err);
      setPushToast(`Push error: ${err?.message || 'Check connection'}`);
      setTimeout(() => setPushToast(''), 3500);
    }
  };

  const toggleTheme = () => {
    const next: Theme =
      theme === 'smoke-white'
        ? 'sky-blue-light'
        : theme === 'sky-blue-light'
        ? 'dark'
        : 'smoke-white';
    setTheme(next);
    if (typeof window !== 'undefined') {
      localStorage.setItem('agy_theme', next);
      document.documentElement.setAttribute('data-theme', next);
    }
  };

  // Switch session
  const handleSelectSession = (id: string) => {
    setActiveSessionId(id);
    clientRef.current?.attachSession(id);
    if (viewMode === 'projects') {
      setViewMode('terminal');
    }
  };

  // Exit & kill session
  const handleKillSession = (id: string) => {
    clientRef.current?.send({ type: 'kill_session', sessionId: id });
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
        setActiveSessionId(remaining[0].id);
        clientRef.current?.attachSession(remaining[0].id);
      } else {
        setActiveSessionId('');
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
    if (lower.includes('skyblue') || lower.includes('sky blue') || (lower.includes('sky') && lower.includes('blue'))) {
      setTheme('sky-blue-light');
      if (typeof window !== 'undefined') {
        localStorage.setItem('agy_theme', 'sky-blue-light');
        document.documentElement.setAttribute('data-theme', 'sky-blue-light');
      }
    } else if (lower.includes('smoke white') || lower.includes('smokewhite')) {
      setTheme('smoke-white');
      if (typeof window !== 'undefined') {
        localStorage.setItem('agy_theme', 'smoke-white');
        document.documentElement.setAttribute('data-theme', 'smoke-white');
      }
    } else if (lower.includes('dark theme') || lower.includes('dark mode')) {
      setTheme('dark');
      if (typeof window !== 'undefined') {
        localStorage.setItem('agy_theme', 'dark');
        document.documentElement.setAttribute('data-theme', 'dark');
      }
    }

    // Echo to chat message history
    const userMsg: ChatMessage = {
      id: String(Date.now()),
      role: 'user',
      content: prompt,
      timestamp: Date.now(),
    };
    setChatMessages((prev) => ({
      ...prev,
      [activeSessionId]: [...(prev[activeSessionId] || []), userMsg],
    }));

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
    });
  };

  const handleLoginSuccess = (token: string, email: string) => {
    setIsAuthenticated(true);
    setUserEmail(email);
    clientRef.current?.connect(token);
  };

  // Complete sign out: closes session and clears credentials
  const handleSignOut = () => {
    if (activeSessionId) {
      clientRef.current?.send({ type: 'kill_session', sessionId: activeSessionId });
    }
    setIsAuthenticated(false);
    setUserEmail('');
    setActiveSessionId('');
    setSessions([]);
    setTerminalOutputs({});
    setChatMessages({});
    clientRef.current?.clearAuth();
  };

  const handleSaveUrl = (e: React.FormEvent) => {
    e.preventDefault();
    if (!inputUrl) return;
    clientRef.current?.setServerUrl(inputUrl);
    setShowUrlModal(false);
  };

  const currentStatus = activeSessionId ? sessionStatuses[activeSessionId] || 'idle' : 'idle';
  const currentPrompt = activeSessionId ? waitingPrompts[activeSessionId] : undefined;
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
              className={`px-2 sm:px-2.5 py-1 rounded-lg transition-all ${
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
              className={`px-2 sm:px-2.5 py-1 rounded-lg transition-all ${
                viewMode === 'chat'
                  ? 'bg-neutral-800 text-neutral-100 font-semibold shadow-sm'
                  : 'text-neutral-400 hover:text-neutral-200'
              }`}
            >
              Chat
            </button>
            <button
              type="button"
              onClick={() => setViewMode('preview')}
              className={`px-2 sm:px-2.5 py-1 rounded-lg transition-all ${
                viewMode === 'preview'
                  ? 'bg-emerald-950 text-emerald-300 font-semibold border border-emerald-800/80'
                  : 'text-neutral-400 hover:text-neutral-200'
              }`}
              title="Open Full View Browser"
            >
              <span className="hidden sm:inline">🌐 Browser</span>
              <span className="sm:hidden inline">🌐 Web</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode('projects')}
              className={`px-2 sm:px-2.5 py-1 rounded-lg transition-all ${
                viewMode === 'projects'
                  ? 'bg-neutral-800 text-neutral-100 font-semibold shadow-sm'
                  : 'text-neutral-400 hover:text-neutral-200'
              }`}
            >
              <span className="hidden sm:inline">Projects</span>
              <span className="sm:hidden inline">Proj</span>
            </button>
          </div>

          {/* Theme Toggle Button (Smoke White / Sky Blue Light / Dark) */}
          <button
            type="button"
            onClick={toggleTheme}
            className="p-1 sm:p-1.5 text-xs text-neutral-400 hover:text-neutral-100 bg-neutral-800/80 hover:bg-neutral-700/80 border border-neutral-700/80 rounded-lg transition-colors shrink-0"
            title={`Theme: ${theme === 'sky-blue-light' ? 'Sky Blue Light' : theme === 'smoke-white' ? 'Smoke White' : 'Dark'} (click to cycle)`}
          >
            {theme === 'sky-blue-light' ? '💎' : theme === 'smoke-white' ? '🎨' : '🌙'}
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

          {/* Web Push Notification Toggle Button (visible on sm+) */}
          <button
            type="button"
            onClick={handlePushToggle}
            className={`hidden sm:inline-flex p-1.5 text-xs rounded-lg border transition-all shrink-0 ${
              pushEnabled
                ? 'bg-emerald-950 text-emerald-400 border-emerald-800'
                : 'text-neutral-400 hover:text-neutral-100 bg-neutral-800/80 hover:bg-neutral-700/80 border-neutral-700/80'
            }`}
            title={pushEnabled ? 'Push notifications active' : 'Enable push notifications for mobile alerts'}
          >
            🔔
          </button>

          {/* Always Visible Red Sign Out Button */}
          <button
            type="button"
            onClick={handleSignOut}
            className="flex items-center gap-1 px-2 sm:px-2.5 py-1 text-xs font-semibold text-red-300 hover:text-red-100 bg-red-950/90 hover:bg-red-900 border border-red-800/80 rounded-lg active:scale-95 transition-all shadow-sm shrink-0"
            title="Exit session and sign out"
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
            <span className="inline text-[11px] sm:text-xs">Exit</span>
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
          disabled={currentStatus === 'stopped'}
          placeholder={
            currentStatus === 'waiting'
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
              When accessing from a phone, enter your PC local IP (e.g. <code>ws://192.168.1.47:4040</code>).
            </p>
            <input
              type="text"
              value={inputUrl}
              onChange={(e) => setInputUrl(e.target.value)}
              placeholder="ws://localhost:4040"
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
