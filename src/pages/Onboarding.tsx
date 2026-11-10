import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../lib/api';
import type { Me } from '../lib/types';
import { LegalFooter } from './Legal';

// ISO 3166-1 alpha-2 codes; names come from the browser in the user's language.
const CODES = 'AD AE AF AG AI AL AM AO AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BW BY BZ CA CD CF CG CH CI CK CL CM CN CO CR CU CV CW CY CZ DE DJ DK DM DO DZ EC EE EG ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GT GU GW GY HK HN HR HT HU ID IE IL IM IN IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS XK YE YT ZA ZM ZW'.split(' ');
const MONTHS = Array.from({ length: 12 }, (_, i) => new Date(2000, i, 1).toLocaleDateString(undefined, { month: 'long' }));

function guessCountry() {
  const tag = (navigator.languages?.[0] || navigator.language || '').split('-')[1];
  return tag && CODES.includes(tag.toUpperCase()) ? tag.toUpperCase() : '';
}

function Frame({ step, children }: { step?: string; children: React.ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col items-center justify-center bg-brand-50 px-4 py-8 dark:bg-slate-950">
      <div className="anim-pop w-full max-w-md rounded-[2rem] bg-white p-6 shadow-xl dark:bg-slate-900 sm:p-8">
        <div className="mb-4 flex items-center gap-2"><img src="/icon.svg" alt="" className="h-9 w-9" /><span className="font-black">Card Shop HQ</span>{step && <span className="muted ml-auto text-xs font-bold">{step}</span>}</div>
        {children}
      </div>
      <LegalFooter className="muted mt-6" />
    </div>
  );
}

/** Sign-up steps after Google: (1) name, age and country, (2) agree to Terms + Privacy. */
export function Onboarding({ me, onDone, onSignOut }: { me: Me; onDone: () => void; onSignOut: () => void }) {
  const u = me.user!;
  const [name, setName] = useState(u.name || '');
  const [month, setMonth] = useState('');
  const [year, setYear] = useState('');
  const [country, setCountry] = useState(u.country || guessCountry());
  const [terms, setTerms] = useState(false);
  const [privacy, setPrivacy] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [under13, setUnder13] = useState(false);
  const countries = useMemo(() => {
    let dn: Intl.DisplayNames | null = null;
    try { dn = new Intl.DisplayNames([navigator.language || 'en'], { type: 'region' }); } catch { dn = null; }
    return CODES.map((c) => ({ c, n: dn?.of(c) || c })).sort((a, b) => a.n.localeCompare(b.n));
  }, []);
  const thisYear = new Date().getFullYear();

  async function saveProfile() {
    setError('');
    if (!name.trim()) return setError('What should we call you?');
    if (!month || !year) return setError('Pick your birth month and year.');
    if (!country) return setError('Pick your country.');
    setBusy(true);
    try {
      const r = await api.post<{ user: unknown; under13?: boolean }>('/api/account/profile', { name: name.trim(), birth_ym: `${year}-${month}`, country });
      if (r.under13) { setUnder13(true); return; }
      onDone();
    } catch (e: any) { setError(e.message); } finally { setBusy(false); }
  }
  async function agree() {
    setError('');
    if (!terms || !privacy) return setError('Please tick both boxes to continue.');
    setBusy(true);
    try { await api.post('/api/account/consent', { terms: true, privacy: true }); onDone(); } catch (e: any) { setError(e.message); } finally { setBusy(false); }
  }

  if (under13) {
    return (
      <Frame>
        <div className="text-center">
          <div className="text-5xl" aria-hidden>🧒</div>
          <h1 className="mt-3 text-2xl font-black">Sorry, you need to be 13 or older</h1>
          <p className="muted mt-2">Card Shop HQ isn't for kids under 13, so we didn't keep any of your information. Ask a parent or guardian to run a shop. They can track your cards for you.</p>
          <button className="btn-primary mt-6 w-full" onClick={() => window.location.assign('/')}>OK</button>
        </div>
      </Frame>
    );
  }

  if (u.needsProfile) {
    return (
      <Frame step="Step 1 of 2">
        <h1 className="text-2xl font-black">Welcome! 👋 Tell us about you</h1>
        <p className="muted mt-1 text-sm">Signed in as {u.email}. <button className="underline" onClick={onSignOut}>Not you?</button></p>
        <div className="mt-5 space-y-4">
          <div><label className="label" htmlFor="ob-name">Your first name</label><input id="ob-name" className="input" value={name} onChange={(e) => setName(e.target.value)} autoComplete="given-name" /></div>
          <div>
            <span className="label">Birthday (month and year)</span>
            <div className="grid grid-cols-2 gap-2">
              <select aria-label="Birth month" className="input" value={month} onChange={(e) => setMonth(e.target.value)}>
                <option value="">Month</option>
                {MONTHS.map((m, i) => <option key={m} value={String(i + 1).padStart(2, '0')}>{m}</option>)}
              </select>
              <select aria-label="Birth year" className="input" value={year} onChange={(e) => setYear(e.target.value)}>
                <option value="">Year</option>
                {Array.from({ length: 100 }, (_, i) => thisYear - i).map((y) => <option key={y} value={y}>{y}</option>)}
              </select>
            </div>
            <p className="muted mt-1 text-xs">Only used to apply age rules (you can't change it later). We don't store your full birthday.</p>
          </div>
          <div>
            <label className="label" htmlFor="ob-country">Country</label>
            <select id="ob-country" className="input" value={country} onChange={(e) => setCountry(e.target.value)} autoComplete="country">
              <option value="">Choose…</option>
              {countries.map(({ c, n }) => <option key={c} value={c}>{n}</option>)}
            </select>
          </div>
        </div>
        {error && <p role="alert" className="mt-4 rounded-2xl bg-rose-50 p-3 text-sm font-semibold text-rose-700 dark:bg-rose-950 dark:text-rose-300">{error}</p>}
        <button className="btn-primary mt-6 w-full text-lg" onClick={saveProfile} disabled={busy}>{busy ? 'Saving…' : 'Next'}</button>
      </Frame>
    );
  }

  const isUpdate = u.hasConsentedBefore;
  return (
    <Frame step={isUpdate ? 'Updated terms' : 'Step 2 of 2'}>
      <h1 className="text-2xl font-black">{isUpdate ? 'We updated our terms' : 'The fine print, made simple'}</h1>
      <ul className="mt-4 space-y-2 text-sm">
        <li>✅ Your data is yours. Download or delete it any time.</li>
        <li>✅ We don't sell your data and don't use ad trackers.</li>
        <li>⚠️ Prices, fees, profit and AI results are estimates. Double-check before you buy or sell.</li>
        <li>⚠️ This isn't financial or tax advice, and the app is provided "as is".</li>
        {u.minor && <li>👨‍👩‍👧 You're under 18, so a parent or guardian must invite you to their shop and agrees to these terms for you.</li>}
      </ul>
      <div className="mt-5 space-y-3">
        <label className="flex cursor-pointer items-start gap-3 rounded-2xl bg-slate-50 p-3 dark:bg-slate-800">
          <input type="checkbox" className="mt-0.5 h-6 w-6 shrink-0 accent-brand-600" checked={terms} onChange={(e) => setTerms(e.target.checked)} />
          <span className="text-sm">I agree to the <Link to="/terms" target="_blank" className="font-bold underline">Terms of Service</Link> (including the limits on liability) and the <Link to="/disclaimer" target="_blank" className="font-bold underline">Disclaimer</Link>.</span>
        </label>
        <label className="flex cursor-pointer items-start gap-3 rounded-2xl bg-slate-50 p-3 dark:bg-slate-800">
          <input type="checkbox" className="mt-0.5 h-6 w-6 shrink-0 accent-brand-600" checked={privacy} onChange={(e) => setPrivacy(e.target.checked)} />
          <span className="text-sm">I have read the <Link to="/privacy" target="_blank" className="font-bold underline">Privacy Policy</Link> and understand how my data is used.</span>
        </label>
      </div>
      {error && <p role="alert" className="mt-4 rounded-2xl bg-rose-50 p-3 text-sm font-semibold text-rose-700 dark:bg-rose-950 dark:text-rose-300">{error}</p>}
      <button className="btn-primary mt-6 w-full text-lg" onClick={agree} disabled={busy}>{busy ? 'Saving…' : 'I agree, continue'}</button>
      <button className="btn-ghost mt-2 w-full text-sm" onClick={onSignOut}>Sign out</button>
    </Frame>
  );
}

/** Signed up but not in any shop yet: accept an invite, create a shop, or wait for a guardian. */
export function Welcome({ me, onChange, onSignOut }: { me: Me; onChange: () => void; onSignOut: () => void }) {
  const u = me.user!;
  const nav = useNavigate();
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const waiting = me.memberships.filter((m) => m.status === 'pending_guardian');

  async function run(fn: () => Promise<unknown>) {
    setBusy(true); setError('');
    try { await fn(); onChange(); } catch (e: any) { setError(e.message); } finally { setBusy(false); }
  }

  return (
    <Frame>
      <h1 className="text-2xl font-black">Hi {u.name || 'there'}! 🎉</h1>
      {me.invites.length > 0 && (
        <div className="mt-4 space-y-3">
          {me.invites.map((i) => (
            <div key={i.id} className="rounded-2xl bg-zap-300/50 p-4">
              <div className="font-bold">📨 {i.inviter_name || i.inviter_email || 'Someone'} invited you to <span className="underline">{i.shop_name}</span> as a {i.role}.</div>
              <div className="mt-3 flex gap-2">
                <button className="btn-primary h-11 flex-1" disabled={busy} onClick={() => run(async () => { await api.post(`/api/invites/${i.token}/accept`); nav('/', { replace: true }); })}>Accept</button>
                <button className="btn-ghost h-11" disabled={busy} onClick={() => run(() => api.post(`/api/invites/${i.token}/decline`))}>No thanks</button>
              </div>
            </div>
          ))}
        </div>
      )}
      {waiting.length > 0 && (
        <div className="mt-4 rounded-2xl bg-brand-50 p-4 text-sm dark:bg-brand-950/40">
          ⏳ You joined <b>{waiting.map((w) => w.name).join(', ')}</b>. Because you're under 18, the shop owner needs to confirm they're your parent or guardian (on their Team page). Then you're in!
          <button className="btn-soft mt-3 h-10 w-full text-sm" onClick={onChange}>Check again</button>
        </div>
      )}
      {!u.minor ? (
        <div className="mt-5">
          <label className="label" htmlFor="new-shop">{me.invites.length ? 'Or start your own shop' : 'Name your shop'}</label>
          <input id="new-shop" className="input" placeholder="e.g. Alex's Card Vault" value={name} onChange={(e) => setName(e.target.value)} />
          <button className="btn-primary mt-3 w-full text-lg" disabled={busy || !name.trim()} onClick={() => run(async () => { await api.post('/api/shops', { name: name.trim(), ref: referral() }); try { localStorage.removeItem('cardshop-ref'); } catch { /* ignore */ } nav('/', { replace: true }); })}>Create my shop</button>
          <p className="muted mt-2 text-xs">You'll be the owner. You can invite family or helpers later from the Team page.</p>
        </div>
      ) : waiting.length === 0 && me.invites.length === 0 && (
        <div className="mt-4 rounded-2xl bg-slate-50 p-4 text-sm dark:bg-slate-800">
          👨‍👩‍👧 Because you're under 18, a parent or guardian needs to create the shop and invite you. Ask them to sign up, then go to <b>Team → Invite</b> and use your email: <b>{u.email}</b>.
          <button className="btn-soft mt-3 h-10 w-full text-sm" onClick={onChange}>I've been invited, check again</button>
        </div>
      )}
      {error && <p role="alert" className="mt-4 rounded-2xl bg-rose-50 p-3 text-sm font-semibold text-rose-700 dark:bg-rose-950 dark:text-rose-300">{error}</p>}
      <div className="mt-6 flex justify-between text-sm">
        <Link className="font-bold text-brand-700 underline dark:text-brand-300" to="/account">My account</Link>
        <button className="font-bold text-slate-500 underline" onClick={onSignOut}>Sign out</button>
      </div>
    </Frame>
  );
}

/** The shop page someone came from in the last 30 days, if any (so that shop can earn a thank-you bonus). */
function referral(): string | undefined {
  try {
    const r = JSON.parse(localStorage.getItem('cardshop-ref') || 'null');
    return r && typeof r.slug === 'string' && Date.now() - r.at < 30 * 864e5 ? r.slug : undefined;
  } catch { return undefined; }
}
