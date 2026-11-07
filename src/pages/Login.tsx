import { useEffect, useRef, useState } from 'react';
import { api } from '../lib/api';
import type { User } from '../lib/types';

declare global {
  interface Window { google?: any }
}

function loadGsi(): Promise<void> {
  if (window.google?.accounts?.id) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'https://accounts.google.com/gsi/client';
    s.async = true;
    s.onload = () => resolve();
    s.onerror = () => reject(new Error('Could not load Google sign-in'));
    document.head.appendChild(s);
  });
}

export default function Login({ onSignedIn }: { onSignedIn: (u: User) => void }) {
  const [config, setConfig] = useState<{ googleClientId: string; devLogin: boolean } | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const btn = useRef<HTMLDivElement>(null);

  useEffect(() => {
    api.get<{ googleClientId: string; devLogin: boolean }>('/api/config').then(setConfig).catch((e) => setError(e.message));
  }, []);

  useEffect(() => {
    if (!config?.googleClientId) return;
    let cancelled = false;
    loadGsi().then(() => {
      if (cancelled || !btn.current) return;
      window.google.accounts.id.initialize({
        client_id: config.googleClientId,
        callback: async (resp: { credential: string }) => {
          setBusy(true); setError('');
          try {
            const r = await api.post<{ user: User }>('/api/auth/google', { credential: resp.credential });
            onSignedIn(r.user);
          } catch (e: any) { setError(e.message); } finally { setBusy(false); }
        },
        ux_mode: 'popup',
      });
      window.google.accounts.id.renderButton(btn.current, { theme: 'filled_blue', size: 'large', shape: 'pill', text: 'continue_with', width: 280 });
    }).catch((e) => setError(e.message));
    return () => { cancelled = true; };
  }, [config, onSignedIn]);

  async function devLogin() {
    setBusy(true);
    try { const r = await api.post<{ user: User }>('/api/auth/dev'); onSignedIn(r.user); } catch (e: any) { setError(e.message); } finally { setBusy(false); }
  }

  return (
    <div className="flex min-h-dvh items-center justify-center bg-gradient-to-b from-brand-600 via-brand-700 to-brand-900 p-4">
      <div className="anim-pop w-full max-w-sm rounded-[2rem] bg-white p-8 text-center shadow-2xl dark:bg-slate-900">
        <img src="/icon.svg" alt="" className="mx-auto h-20 w-20" />
        <h1 className="mt-4 text-3xl font-black tracking-tight">Card Shop HQ</h1>
        <p className="muted mt-1">Track your cards, sales and money. All in one spot. ⚡</p>
        <div className="mt-8 flex min-h-[44px] flex-col items-center gap-3">
          {config?.googleClientId ? <div ref={btn} /> : config && !config.devLogin ? (
            <p className="rounded-2xl bg-amber-50 p-3 text-sm text-amber-900">Google sign-in isn't set up yet. Set <code>GOOGLE_CLIENT_ID</code> on the server.</p>
          ) : null}
          {config?.devLogin && <button className="btn-soft w-full" onClick={devLogin} disabled={busy}>Dev sign in (local only)</button>}
          {busy && <p className="muted text-sm">Signing you in…</p>}
          {error && <p role="alert" className="rounded-2xl bg-rose-50 p-3 text-sm font-semibold text-rose-700 dark:bg-rose-950 dark:text-rose-300">{error}</p>}
        </div>
        <p className="muted mt-8 text-xs">Only people on the guest list can get in.</p>
      </div>
    </div>
  );
}
