import { useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { api } from '../lib/api';
import type { AppConfig } from '../lib/types';
import { LegalFooter } from './Legal';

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
    s.onerror = () => reject(new Error('Could not load Google sign-in. Check your connection.'));
    document.head.appendChild(s);
  });
}

const FEATURES = [
  ['📷', 'Scan cards with AI', 'Snap a photo: name, set, picture and market price filled in.'],
  ['💰', 'Know your real profit', 'Fees, shipping and card costs worked out for every sale.'],
  ['📚', 'Bulk lots & packs', 'Split a lot\'s cost fairly and build mystery packs.'],
  ['👥', 'Run it as a team', 'Invite family or helpers with the right level of access.'],
];

/** Public front page: explains the app and signs people up / in with Google. */
export default function Login({ config, onSignedIn }: { config: AppConfig | null; onSignedIn: () => void }) {
  const token = /^\/join\/[\w-]+/.test(useLocation().pathname);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [devEmail, setDevEmail] = useState('dev@example.com');
  const btn = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!config?.googleClientId) return;
    let cancelled = false;
    loadGsi().then(() => {
      if (cancelled || !btn.current) return;
      window.google.accounts.id.initialize({
        client_id: config.googleClientId,
        callback: async (resp: { credential: string }) => {
          setBusy(true); setError('');
          try { await api.post('/api/auth/google', { credential: resp.credential }); onSignedIn(); } catch (e: any) { setError(e.message); } finally { setBusy(false); }
        },
        ux_mode: 'popup',
      });
      window.google.accounts.id.renderButton(btn.current, { theme: 'filled_blue', size: 'large', shape: 'pill', text: 'continue_with', width: 280 });
    }).catch((e) => setError(e.message));
    return () => { cancelled = true; };
  }, [config, onSignedIn]);

  async function devLogin() {
    setBusy(true);
    try { await api.post('/api/auth/dev', { email: devEmail }); onSignedIn(); } catch (e: any) { setError(e.message); } finally { setBusy(false); }
  }

  return (
    <div className="min-h-dvh bg-gradient-to-b from-brand-600 via-brand-700 to-brand-900 px-4 py-8 text-white">
      <div className="mx-auto grid max-w-5xl items-center gap-8 md:grid-cols-2">
        <div>
          <div className="flex items-center gap-3"><img src="/icon.svg" alt="" className="h-14 w-14" /><span className="text-2xl font-black">Card Shop HQ</span></div>
          <h1 className="mt-6 text-4xl font-black leading-tight md:text-5xl">Run your card business like a pro. ⚡</h1>
          <p className="mt-3 text-lg opacity-90">The simple, free way to track your Pokémon card inventory, sales, money and live shows on Whatnot and more.</p>
          <ul className="mt-6 grid gap-3 sm:grid-cols-2">
            {FEATURES.map(([e, t, d]) => (
              <li key={t} className="rounded-2xl bg-white/10 p-3 backdrop-blur">
                <div className="font-bold"><span aria-hidden>{e}</span> {t}</div>
                <div className="text-sm opacity-85">{d}</div>
              </li>
            ))}
          </ul>
        </div>

        <div className="anim-pop rounded-[2rem] bg-white p-6 text-center text-slate-900 shadow-2xl dark:bg-slate-900 dark:text-slate-100 sm:p-8">
          {token && <p className="mb-4 rounded-2xl bg-zap-300/60 p-3 text-sm font-bold text-slate-900">🎉 You've been invited to a shop! Sign in with the Google account the invite was sent to.</p>}
          <h2 className="text-2xl font-black">Sign up or sign in</h2>
          <p className="muted mt-1 text-sm">One button. It's free. No new password to remember.</p>
          <div className="mt-6 flex min-h-[44px] flex-col items-center gap-3">
            {config?.googleClientId ? <div ref={btn} /> : config && !config.devLogin ? (
              <p className="rounded-2xl bg-amber-50 p-3 text-sm text-amber-900">Sign-in isn't set up on this server yet.</p>
            ) : null}
            {config?.devLogin && (
              <div className="w-full rounded-2xl bg-slate-50 p-3 dark:bg-slate-800">
                <label className="label text-left" htmlFor="dev-email">Dev email (local testing only)</label>
                <div className="flex gap-2">
                  <input id="dev-email" className="input h-11 flex-1" value={devEmail} onChange={(e) => setDevEmail(e.target.value)} />
                  <button className="btn-soft h-11" onClick={devLogin} disabled={busy}>Dev sign in</button>
                </div>
              </div>
            )}
            {busy && <p className="muted text-sm">Signing you in…</p>}
            {error && <p role="alert" className="rounded-2xl bg-rose-50 p-3 text-sm font-semibold text-rose-700 dark:bg-rose-950 dark:text-rose-300">{error}</p>}
          </div>
          <p className="muted mt-6 text-xs leading-relaxed">
            By continuing, you agree to our <Link className="underline" to="/terms">Terms of Service</Link> and confirm you've read our <Link className="underline" to="/privacy">Privacy Policy</Link>.
            You must be 18+ to open a shop. Ages 13–17 can join a parent's or guardian's shop. Not for children under 13.
          </p>
          {config?.signupMode === 'invite' && <p className="muted mt-2 text-xs">New sign-ups are by invitation only right now.</p>}
        </div>
      </div>
      <LegalFooter className="mt-10 opacity-80" />
      <p className="mt-2 text-center text-[11px] opacity-60">Not affiliated with Nintendo, The Pokémon Company, Whatnot, eBay or TCGplayer.</p>
    </div>
  );
}
