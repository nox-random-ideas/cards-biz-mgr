import { useEffect, useRef, useState } from 'react';
import { ExternalLink, KeyRound, Loader2, Zap } from 'lucide-react';
import { api, useData } from '../lib/api';
import { useApp } from '../lib/app';
import { money } from '../lib/format';
import { keyTail, PROVIDERS, saveOwnAi, startOpenRouter, testKey, useOwnAi, type OwnAi, type ProviderId } from '../lib/ownAi';
import type { AiStatus, AiUsage, LedgerLine } from '../lib/types';
import { useToast } from './ui';

const photos = (credits: number, price: number) => Math.floor(credits / Math.max(1, price));
const when = (ts: string) => new Date(ts.replace(' ', 'T') + 'Z').toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
const LEDGER_LABEL: Record<LedgerLine['kind'], string> = { welcome: '🎁 Welcome credits', purchase: '💳 Bought credits', grant: '🎁 From Card Shop HQ', use: '📷 Card photo read', refund: '↩️ Given back' };

/** Settings → AI: shop credits (the shop pays us) and "your own AI" (the person's key, kept on their device). */
export default function AiSettings() {
  const { data, reload } = useData<AiUsage>('/api/ai/usage');
  const own = useOwnAi();
  const box = useRef<HTMLElement>(null);
  useEffect(() => { if (window.location.hash === '#ai') setTimeout(() => box.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 100); }, []);

  const usingOwn = Boolean(own.ai?.on);
  return (
    <section id="ai" ref={box} className="card mb-4 scroll-mt-4">
      <h2 className="text-lg font-black">🤖 AI card reading</h2>
      <p className="muted mb-3 text-sm">Snap a photo and AI fills in the card for you. Pick how it's paid for:</p>
      {own.ready && data && (
        <p className="mb-3 rounded-2xl bg-slate-50 p-3 text-sm dark:bg-slate-800/60">
          Your scans use: <b>{usingOwn ? `your own ${PROVIDERS[own.ai!.provider].name}` : data.shopAi ? 'shop credits' : 'nothing yet (connect your own AI below)'}</b>
        </p>
      )}
      <div className="grid items-start gap-3 md:grid-cols-2">
        <Credits data={data} reload={reload} active={!usingOwn} />
        <OwnAiBox />
      </div>
      {data && <History data={data} />}
    </section>
  );
}

function Credits({ data, reload, active }: { data: AiStatus | null; reload: () => void; active: boolean }) {
  const { role, user } = useApp();
  const toast = useToast();
  const [showPacks, setShowPacks] = useState(false);
  const [busy, setBusy] = useState(false);
  if (!data) return <div className="rounded-2xl p-4 ring-1 ring-slate-200 dark:ring-slate-700"><Loader2 className="h-5 w-5 animate-spin" /></div>;
  const price = data.prices.identify;

  async function request(pack: string) {
    setBusy(true);
    try {
      await api.post('/api/billing/requests', { pack });
      setShowPacks(false); reload();
      toast({ tone: 'good', text: `Request sent ✅ We'll contact you at ${user.email} about paying, then add the credits.` });
    } catch (e: any) { toast({ tone: 'bad', text: e.message }); } finally { setBusy(false); }
  }
  async function cancel() {
    if (!data?.pending) return;
    setBusy(true);
    try { await api.del(`/api/billing/requests/${data.pending.id}`); reload(); toast({ tone: 'info', text: 'Request cancelled.' }); } catch (e: any) { toast({ tone: 'bad', text: e.message }); } finally { setBusy(false); }
  }

  return (
    <div className={`rounded-2xl p-4 ring-1 ${active && data.shopAi ? 'ring-2 ring-brand-500' : 'ring-slate-200 dark:ring-slate-700'}`}>
      <div className="flex items-center gap-2 font-black"><Zap className="h-5 w-5 text-brand-600" /> Shop credits</div>
      {!data.shopAi ? (
        <p className="muted mt-2 text-sm">Shop credits aren't available yet. You can connect your own AI meanwhile.</p>
      ) : (
        <>
          <div className="mt-2 text-3xl font-black" data-testid="credit-balance">{data.balance.toLocaleString()}<span className="muted ml-1 text-base font-semibold">credits</span></div>
          <p className="muted text-sm">≈ {photos(data.balance, price).toLocaleString()} card photos · {price} credits per photo · photos where no card is found are free</p>
          {data.pending ? (
            <div className="mt-3 rounded-xl bg-amber-50 p-3 text-sm text-amber-950">
              ⏳ You asked for <b>{data.pending.credits.toLocaleString()} credits ({money(data.pending.price_cents)})</b>. We'll add them once payment is sorted.
              {role === 'owner' && <button className="mt-2 block font-bold underline" onClick={cancel} disabled={busy}>Cancel request</button>}
            </div>
          ) : !data.canBuy ? (
            <p className="muted mt-3 text-sm">Buying more credits isn't open yet. You can connect your own AI meanwhile.</p>
          ) : role !== 'owner' ? (
            <p className="muted mt-3 text-sm">Only the shop owner can get more credits.</p>
          ) : !showPacks ? (
            <button className="btn-primary mt-3 h-11 w-full" onClick={() => setShowPacks(true)}>Get more credits</button>
          ) : (
            <div className="anim-pop mt-3 space-y-2">
              {data.packs.map((p) => (
                <button key={p.id} disabled={busy} onClick={() => request(p.id)} className="flex min-h-[44px] w-full items-center justify-between rounded-xl bg-slate-50 px-3 py-2 text-left ring-1 ring-slate-200 active:scale-[.98] dark:bg-slate-800 dark:ring-slate-700">
                  <span><b>{p.credits.toLocaleString()} credits</b> <span className="muted text-xs">≈ {photos(p.credits, price).toLocaleString()} photos</span></span>
                  <b>{money(p.priceCents)}</b>
                </button>
              ))}
              <p className="muted text-xs">Tapping a pack sends a request. We'll contact you about payment before anything is charged.</p>
              <button className="btn-ghost h-10 w-full text-sm" onClick={() => setShowPacks(false)}>Not now</button>
            </div>
          )}
        </>
      )}
    </div>
  );
}

function OwnAiBox() {
  const { role, user } = useApp();
  const [grownUp, setGrownUp] = useState(false);
  const own = useOwnAi();
  const toast = useToast();
  const [provider, setProvider] = useState<ProviderId>('anthropic');
  const [key, setKey] = useState('');
  const [model, setModel] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirmOff, setConfirmOff] = useState(false);
  const p = PROVIDERS[provider];

  if (role === 'viewer') return null;
  if (!own.ready) return <div className="rounded-2xl p-4 ring-1 ring-slate-200 dark:ring-slate-700"><Loader2 className="h-5 w-5 animate-spin" /></div>;

  async function connect() {
    const ai: OwnAi = { provider, key: key.trim(), model: model.trim() || p.defaultModel, on: true };
    if (ai.key.length < 10) { toast({ tone: 'bad', text: `Paste your ${p.company} key first.` }); return; }
    setBusy(true);
    try {
      await testKey(ai);
      await saveOwnAi(ai);
      setKey(''); setModel('');
      toast({ tone: 'good', text: `${p.name} connected 🔑 Your scans now use it.` });
    } catch (e: any) { toast({ tone: 'bad', text: e.message }); } finally { setBusy(false); }
  }

  const cur = own.ai;
  return (
    <div className={`rounded-2xl p-4 ring-1 ${cur?.on ? 'ring-2 ring-emerald-500' : 'ring-slate-200 dark:ring-slate-700'}`}>
      <div className="flex items-center gap-2 font-black"><KeyRound className="h-5 w-5 text-emerald-600" /> Your own AI</div>
      <p className="muted mt-1 text-sm">Use your own Claude, OpenAI, Gemini or OpenRouter account. Your key stays on this device. It's never sent to Card Shop HQ and only your scans use it. You pay that company directly.</p>
      {cur ? (
        <div className="mt-3 space-y-2 text-sm">
          <div>✅ <b>{PROVIDERS[cur.provider].name}</b> connected <span className="muted">(key {keyTail(cur.key)} · {cur.model})</span></div>
          {!own.remembered && <p className="rounded-xl bg-amber-50 p-2 text-xs text-amber-950">This browser won't let us save it, so you'll need to connect again next time.</p>}
          <label className="flex min-h-[44px] items-center gap-3 font-semibold">
            <input type="checkbox" className="h-5 w-5" checked={cur.on} onChange={(e) => saveOwnAi({ ...cur, on: e.target.checked })} />
            Use it for my scans
          </label>
          {confirmOff ? (
            <div className="flex gap-2">
              <button className="btn h-11 flex-1 bg-rose-600 text-white" onClick={async () => { await saveOwnAi(null); setConfirmOff(false); toast({ tone: 'info', text: 'Disconnected. The key was removed from this device.' }); }}>Yes, remove it</button>
              <button className="btn-ghost h-11" onClick={() => setConfirmOff(false)}>Keep</button>
            </div>
          ) : <button className="btn-ghost h-11 text-sm" onClick={() => setConfirmOff(true)}>Disconnect</button>}
        </div>
      ) : (
        <div className="mt-3">
          <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="AI company">
            {(Object.keys(PROVIDERS) as ProviderId[]).map((id) => (
              <button key={id} role="radio" aria-checked={provider === id} onClick={() => { setProvider(id); setModel(''); }}
                className={`chip h-11 justify-center text-sm ${provider === id ? 'chip-on' : 'chip-off'}`}>{PROVIDERS[id].name}</button>
            ))}
          </div>
          <p className="muted mt-2 text-xs">{p.note}</p>
          {user.minor && (
            <label className="mt-2 flex items-start gap-3 rounded-xl bg-amber-50 p-3 text-sm text-amber-950">
              <input type="checkbox" className="mt-0.5 h-5 w-5 shrink-0" checked={grownUp} onChange={(e) => setGrownUp(e.target.checked)} />
              <span>AI companies need account holders to be adults. <b>I'm a parent or guardian</b>, and I'm connecting my own account on this device.</span>
            </label>
          )}
          {user.minor && !grownUp ? (
            <p className="muted mt-2 text-sm">Ask a parent or guardian to connect their AI account here.</p>
          ) : provider === 'openrouter' ? (
            <button className="btn-primary mt-3 h-11 w-full" onClick={() => startOpenRouter().catch((e) => toast({ tone: 'bad', text: e.message }))}>Connect with OpenRouter</button>
          ) : (
            <>
              <a className="mt-2 inline-flex min-h-[44px] items-center gap-1 text-sm font-bold text-brand-700 underline dark:text-brand-300" href={p.keyUrl} target="_blank" rel="noreferrer">Get a key from {p.company} <ExternalLink className="h-4 w-4" /></a>
              <input type="password" autoComplete="off" className="input mt-1" placeholder={p.keyHint} value={key} onChange={(e) => setKey(e.target.value)} aria-label={`${p.company} API key`} />
              <button className="btn-primary mt-2 h-11 w-full" onClick={connect} disabled={busy || !key.trim()}>{busy ? 'Checking the key…' : `Connect ${p.name}`}</button>
            </>
          )}
          <details className="mt-2 text-sm">
            <summary className="muted cursor-pointer">Model (optional)</summary>
            <input className="input mt-1" placeholder={p.defaultModel} value={model} onChange={(e) => setModel(e.target.value)} aria-label="Model name" />
            <p className="muted mt-1 text-xs">Leave empty to use {p.defaultModel}. It must be able to read photos.</p>
          </details>
        </div>
      )}
    </div>
  );
}

function History({ data }: { data: AiUsage }) {
  const { role } = useApp();
  const lines = data.ledger;
  if (!lines.length && !data.recent.length) return null;
  return (
    <details className="mt-4">
      <summary className="cursor-pointer text-sm font-bold text-brand-700 dark:text-brand-300">History{data.usedThisMonth > 0 ? ` · ${data.usedThisMonth} credits used this month` : ''}</summary>
      {role !== 'viewer' && lines.length > 0 && (
        <ul className="mt-2 divide-y divide-slate-100 text-sm dark:divide-slate-800">
          {lines.map((l) => (
            <li key={l.id} className="flex items-center justify-between gap-2 py-1.5">
              <span>{LEDGER_LABEL[l.kind]}{l.note && l.kind !== 'use' ? <span className="muted text-xs"> · {l.note}</span> : null}<span className="muted block text-xs">{when(l.at)}</span></span>
              <span className={`font-bold ${l.delta > 0 ? 'text-emerald-600' : ''}`}>{l.delta > 0 ? '+' : ''}{l.delta}</span>
            </li>
          ))}
        </ul>
      )}
      {data.byMonth.some((m) => m.own_scans > 0) && (
        <p className="muted mt-2 text-xs">Read with people's own AI (not charged here): {data.byMonth.filter((m) => m.own_scans).map((m) => `${m.month}: ${m.own_scans}`).join(' · ')}</p>
      )}
    </details>
  );
}
