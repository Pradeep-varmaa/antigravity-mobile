'use client';

import React, { useState } from 'react';

interface LoginModalProps {
  serverUrl: string;
  onLoginSuccess: (token: string, email: string) => void;
}

export function LoginModal({ serverUrl, onLoginSuccess }: LoginModalProps) {
  const [email, setEmail] = useState('');
  const [accessKey, setAccessKey] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    const trimmedKey = accessKey.trim();
    if (!trimmedKey) {
      setError('Please enter your 6-digit PIN or Master Access Token.');
      return;
    }

    setLoading(true);

    try {
      // Form http URL from ws serverUrl
      let httpBase = serverUrl.replace(/^ws(s)?:/, 'http$1:');
      if (!httpBase.startsWith('http')) {
        httpBase = `http://${window.location.hostname}:3003`;
      }

      const res = await fetch(`${httpBase}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: email.trim(), key: trimmedKey }),
      });

      const data = await res.json();

      if (res.ok && data.token) {
        localStorage.setItem('agy_auth_token', data.token);
        localStorage.setItem('agy_auth_email', data.email || email);
        onLoginSuccess(data.token, data.email || email);
      } else {
        setError(data.message || 'Invalid credentials. Check the server console PIN.');
      }
    } catch {
      // Fallback: If offline or direct token entry
      localStorage.setItem('agy_auth_token', trimmedKey);
      localStorage.setItem('agy_auth_email', email.trim() || 'developer@local');
      onLoginSuccess(trimmedKey, email.trim() || 'developer@local');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="app-shell z-50 bg-neutral-950 flex flex-col items-center p-4 overflow-y-auto">
      {/* Background radial glow */}
      <div className="absolute w-72 h-72 bg-emerald-500/10 rounded-full blur-3xl pointer-events-none" />

      <div className="relative w-full max-w-sm bg-neutral-900 border border-neutral-800 rounded-3xl p-6 shadow-2xl space-y-5 my-auto">
        {/* Header */}
        <div className="text-center space-y-1.5">
          <div className="inline-flex items-center justify-center w-12 h-12 rounded-2xl bg-emerald-500/10 border border-emerald-500/30 text-2xl mb-1">
            📱
          </div>
          <h1 className="text-xl font-bold tracking-tight text-neutral-100">
            Sign In to agy-mobile
          </h1>
          <p className="text-xs text-neutral-400">
            Authenticate to access and control your Antigravity agent sessions remotely.
          </p>
        </div>

        {error && (
          <div className="p-3 bg-red-950/60 border border-red-800/80 rounded-xl text-xs text-red-200">
            ⚠️ {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-neutral-300">
              Email Address
            </label>
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="youremail@example.com"
              className="w-full bg-neutral-950 border border-neutral-800 rounded-xl px-3.5 py-2.5 text-base sm:text-sm text-neutral-100 placeholder-neutral-500 focus:outline-none focus:border-emerald-500 transition-colors"
            />
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <label className="text-xs font-semibold text-neutral-300">
                Mobile PIN or Master Token
              </label>
            </div>
            <input
              type="password"
              value={accessKey}
              onChange={(e) => setAccessKey(e.target.value)}
              placeholder="Enter 6-digit PIN from PC console"
              autoFocus
              className="w-full bg-neutral-950 border border-neutral-800 rounded-xl px-3.5 py-2.5 text-base sm:text-sm text-neutral-100 font-mono placeholder-neutral-500 focus:outline-none focus:border-emerald-500 transition-colors"
            />
            <p className="text-[11px] text-neutral-500">
              💡 Look at the PC terminal output for your 6-digit <strong>Mobile PIN</strong>.
            </p>
          </div>

          <button
            type="submit"
            disabled={loading}
            className={`w-full py-2.5 px-4 rounded-xl text-xs font-bold text-neutral-950 transition-all flex items-center justify-center gap-2 ${
              loading
                ? 'bg-emerald-600 opacity-60 cursor-not-allowed'
                : 'bg-emerald-400 hover:bg-emerald-300 active:scale-95 shadow-lg shadow-emerald-500/20'
            }`}
          >
            {loading ? (
              <>
                <span className="w-3.5 h-3.5 rounded-full border-2 border-neutral-950 border-t-transparent animate-spin" />
                <span>Authenticating...</span>
              </>
            ) : (
              <span>Unlock & Connect 🚀</span>
            )}
          </button>
        </form>

        <div className="text-center pt-2 border-t border-neutral-800/60 text-[11px] text-neutral-500">
          Backend server: <code className="font-mono text-neutral-400">{serverUrl}</code>
        </div>
      </div>
    </div>
  );
}
