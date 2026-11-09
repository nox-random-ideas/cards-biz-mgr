import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Check, ChevronDown, ImagePlus, Layers, Loader2, Search, Trash2 } from 'lucide-react';
import { api, dataChanged, useData } from '../lib/api';
import { useApp } from '../lib/app';
import { centsToInput, money, parseMoney, todayStr } from '../lib/format';
import { uploadPhotoWithData } from '../lib/photo';
import { ownReading, PROVIDERS, useOwnAi } from '../lib/ownAi';
import { CONDITIONS, type AiStatus, type Intake, type IntakeRow, type IntakeSource, type Item, type Lot } from '../lib/types';
import { Field, MoneyInput, PageHeader, Stepper, useToast } from '../components/ui';
import { CardThumb, CatalogSearch } from '../components/cards';
import { LiveCamera, cameraSupported } from '../components/Camera';

const SOURCES: { id: IntakeSource; emoji: string; label: string; hint: string }[] = [
  { id: 'bought', emoji: '🛍️', label: 'I bought them', hint: 'The price you paid is shared across the cards by value.' },
  { id: 'opened', emoji: '📦', label: 'Pulled from packs', hint: 'The cost of the packs/box you opened moves to the cards you pulled.' },
  { id: 'gift', emoji: '🎁', label: 'Gift or trade', hint: 'They cost you nothing (you can edit any card later).' },
  { id: 'own', emoji: '🗂️', label: 'Already mine', hint: "Cards you've had a while. Add what you paid later if you know it." },
];

type Done = { added: number; units: number; value: number; lotId: number | null };

/**
 * "Add cards": one flow for every way cards come in.
 * 1) where from  2) snap photos (AI reads them in the background)  3) quick check  4) save.
 * The batch is saved on the server as you go, so nothing is lost if you leave.
 */
export default function AddCards() {
  const toast = useToast();
  const nav = useNavigate();
  const [params] = useSearchParams();
  const ai = useData<AiStatus>('/api/ai/status');
  const [intake, setIntake] = useState<Intake | null>(null);
  const [loadError, setLoadError] = useState('');
  const [queue, setQueue] = useState(0);
  const [spent, setSpent] = useState(0);
  const [tab, setTab] = useState<'check' | 'all'>('all');
  const [panel, setPanel] = useState<'' | 'search' | 'bulk'>('');
  const [saving, setSaving] = useState(false);
  const [done, setDone] = useState<Done | null>(null);
  const [resumed, setResumed] = useState(false);
  const pick = useRef<HTMLInputElement>(null);
  const jobs = useRef<File[]>([]);
  const running = useRef(false);
  const seq = useRef(0);
  const inflight = useRef(0);
  const dropped = useRef(false);
  const idRef = useRef<number | null>(null);
  const flushSource = useRef<null | (() => Promise<unknown>)>(null);

  // Load the open batch (or start one). ?source=bought&lot=12 pre-select where the cards come from.
  const start = useCallback(async () => {
    setLoadError('');
    try {
      let cur = await api.get<Intake | null>('/api/intakes/current');
      if (cur && cur.rows.length) setResumed(true);
      if (!cur) cur = await api.post<Intake>('/api/intakes', {});
      const want = params.get('source') as IntakeSource | null;
      const lot = Number(params.get('lot')) || null;
      if (!cur.rows.length && (want || lot)) {
        cur = await api.put<Intake>(`/api/intakes/${cur.id}`, lot ? { source: 'lot', lot_id: lot } : { source: want });
      } else if (cur.rows.length && lot && cur.lot_id !== lot) {
        toast({ tone: 'info', text: 'You have an unfinished batch. Finish it (or tap "Start over") before adding cards to that lot.' });
      }
      idRef.current = cur.id;
      setIntake(cur);
    } catch (e: any) { setLoadError(e.message); }
  }, [params]);
  useEffect(() => { start(); }, [start]);

  /** After a burst of edits, make sure the screen shows exactly what the server has. */
  async function settle() {
    if (inflight.current > 0 || !dropped.current || !idRef.current) return;
    dropped.current = false;
    const my = ++seq.current;
    try {
      const cur = await api.get<Intake | null>('/api/intakes/current');
      if (my !== seq.current) return;
      if (cur && cur.id === idRef.current) setIntake(cur);
      else { toast({ tone: 'info', text: 'That batch was finished somewhere else, so here is a fresh one.' }); start(); }
    } catch { /* the next edit will refresh */ }
  }
  /** Apply a server reply unless something newer happened since (then re-sync once all replies are in). */
  async function send<T extends Intake>(fn: () => Promise<T>) {
    const my = ++seq.current;
    inflight.current++;
    try {
      const r = await fn();
      if (my === seq.current) setIntake(r); else dropped.current = true;
      return r;
    } catch (e: any) {
      toast({ tone: 'bad', text: e.message }); dropped.current = true; return null;
    } finally { inflight.current--; settle(); }
  }

  // Photos are read one after another in the background while you keep shooting.
  async function runQueue() {
    if (running.current) return;
    running.current = true;
    while (jobs.current.length) {
      setQueue(jobs.current.length); // waiting + the one being read now
      const file = jobs.current.shift()!;
      try {
        const { url, data } = await uploadPhotoWithData(file);
        // With their own AI on, the photo is read right here in the browser first.
        const own = await ownReading({ url, data });
        const my = ++seq.current;
        inflight.current++;
        let r: Intake;
        try { r = await api.post<Intake>(`/api/intakes/${idRef.current}/photos`, { photo: url, own: own ?? undefined }); } finally { inflight.current--; }
        if (my === seq.current) setIntake(r); else dropped.current = true;
        settle();
        if (r.credits) setSpent((s) => s + (r.credits || 0));
        if (!own) ai.reload(); // show the new credit balance
        if (r.warning) toast({ tone: 'info', text: r.warning });
        else if (r.merged?.length && !r.added?.length) toast({ tone: 'good', text: 'Same card again: added +1 to it.' });
      } catch (e: any) {
        toast({ tone: 'bad', text: e.message });
      }
    }
    running.current = false;
    setQueue(0);
  }
  function addFiles(files: File[]) {
    if (!files.length || !idRef.current) return;
    jobs.current.push(...files.slice(0, 30));
    setQueue(jobs.current.length);
    runQueue();
  }

  const rows = intake?.rows || [];
  const live = rows.filter((r) => r.status !== 'skipped');
  const checks = live.filter((r) => r.status === 'check');
  const units = live.reduce((a, r) => a + r.qty, 0);
  const worth = live.reduce((a, r) => a + r.qty * (r.market_cents ?? r.price_cents ?? 0), 0);
  const shown = tab === 'check' ? checks : live;
  useEffect(() => { if (!checks.length && tab === 'check') setTab('all'); }, [checks.length, tab]);

  async function save() {
    if (!intake) return;
    if (checks.length) {
      setTab('check');
      document.getElementById('review')?.scrollIntoView({ behavior: 'smooth' });
      toast({ tone: 'info', text: `${checks.length} card${checks.length === 1 ? ' needs' : 's need'} a quick look first 👀` });
      return;
    }
    setSaving(true);
    try {
      if (flushSource.current) await flushSource.current();
      const r = await api.post<Done>(`/api/intakes/${intake.id}/commit`, {});
      dataChanged(); setDone(r); setIntake(null); idRef.current = null;
    } catch (e: any) { toast({ tone: 'bad', text: e.message }); } finally { setSaving(false); }
  }
  async function discard() {
    if (!intake) return;
    await api.del(`/api/intakes/${intake.id}`).catch(() => {});
    setIntake(null); setResumed(false); start();
    toast({ tone: 'info', text: 'Started a fresh batch.' });
  }

  if (done) {
    return (
      <div className="card anim-pop mx-auto mt-6 max-w-md text-center">
        <div className="text-6xl" aria-hidden>🎉</div>
        <h1 className="mt-2 text-2xl font-black">Added {done.units} card{done.units === 1 ? '' : 's'}!</h1>
        <p className="muted mt-1">Worth about {money(done.value)}{done.lotId ? '. The cost was split across them automatically.' : '.'}</p>
        <div className="mt-5 grid gap-2">
          <button className="btn-primary" onClick={() => { setDone(null); setResumed(false); start(); }}>📷 Add more cards</button>
          <Link className="btn-soft" to="/cards">See my cards</Link>
          {done.lotId && <Link className="btn-ghost" to={`/lots/${done.lotId}`}>See the cost split</Link>}
        </div>
      </div>
    );
  }
  if (loadError) return <div className="card mt-6 text-center"><p className="font-bold">😕 {loadError}</p><button className="btn-primary mt-3" onClick={start}>Try again</button></div>;
  if (!intake) return <div className="flex justify-center py-16"><Loader2 className="h-8 w-8 animate-spin text-brand-600" /></div>;

  return (
    <div className="pb-28">
      <PageHeader title="Add cards 📷" subtitle="Snap them, check them, done. AI fills in the rest." />
      {resumed && rows.length > 0 && (
        <div className="mb-3 flex items-center gap-2 rounded-2xl bg-brand-100 p-3 text-sm font-semibold text-brand-900 dark:bg-brand-900/50 dark:text-brand-100">
          <span className="flex-1">👋 Picking up where you left off ({live.length} card{live.length === 1 ? '' : 's'}).</span>
          <button className="text-xs underline" onClick={discard}>Start over</button>
        </div>
      )}

      <SourcePicker intake={intake} send={send} registerFlush={(f) => { flushSource.current = f; }} />

      {/* 2. Snap */}
      <section className="card mb-4">
        <h2 className="mb-3 font-black">2 · Snap your cards</h2>
        <AiLine status={ai.data} />
        {cameraSupported() && <LiveCamera onCapture={(f) => addFiles([f])} busyCount={queue} />}
        <div className="mt-3 grid grid-cols-3 gap-2">
          <button className="btn-soft h-14 flex-col gap-0 text-xs" onClick={() => pick.current?.click()}><ImagePlus className="h-5 w-5" />Choose photos</button>
          <button className={`btn-soft h-14 flex-col gap-0 text-xs ${panel === 'search' ? 'ring-2 ring-brand-500' : ''}`} onClick={() => setPanel(panel === 'search' ? '' : 'search')}><Search className="h-5 w-5" />Search a card</button>
          <button className={`btn-soft h-14 flex-col gap-0 text-xs ${panel === 'bulk' ? 'ring-2 ring-brand-500' : ''}`} onClick={() => setPanel(panel === 'bulk' ? '' : 'bulk')}><Layers className="h-5 w-5" />Bulk / commons</button>
        </div>
        <input ref={pick} type="file" accept="image/*" multiple className="sr-only" onChange={(e) => { addFiles(Array.from(e.target.files || [])); e.target.value = ''; }} />
        {queue > 0 && <p className="mt-3 flex items-center gap-2 text-sm font-semibold"><Loader2 className="h-4 w-4 animate-spin text-brand-600" /> Reading {queue} photo{queue === 1 ? '' : 's'}… keep going!</p>}
        {panel === 'search' && <div className="anim-pop mt-3"><CatalogSearch pickLabel="Add" autoFocus={false} onPick={(c) => send(() => api.post<Intake>(`/api/intakes/${intake.id}/rows`, { catalog_id: c.id })).then((r) => r && toast({ tone: 'good', text: `${c.name} added` }))} /></div>}
        {panel === 'bulk' && <BulkForm onAdd={(name, qty, each) => send(() => api.post<Intake>(`/api/intakes/${intake.id}/rows`, { name, qty, kind: 'lot', price_cents: each })).then((r) => r && setPanel(''))} />}
        <p className="muted mt-3 text-xs">💡 Lay cards flat in good light, fronts up. Up to ~20 cards per photo. {spent > 0 && <>AI credits used this batch: <b>{spent}</b></>}</p>
      </section>

      {/* 3. Check */}
      <section id="review" className="mb-4 scroll-mt-4">
        <div className="mb-2 flex items-center gap-2">
          <h2 className="font-black">3 · Quick check</h2>
          {live.length > 0 && (
            <div className="ml-auto flex gap-1" role="tablist">
              <button role="tab" aria-selected={tab === 'check'} disabled={!checks.length} className={`chip h-8 px-3 text-xs ${tab === 'check' ? 'chip-on' : 'chip-off'} disabled:opacity-40`} onClick={() => setTab('check')}>👀 Needs a look ({checks.length})</button>
              <button role="tab" aria-selected={tab === 'all'} className={`chip h-8 px-3 text-xs ${tab === 'all' ? 'chip-on' : 'chip-off'}`} onClick={() => setTab('all')}>All ({live.length})</button>
            </div>
          )}
        </div>
        {live.length === 0 && queue === 0 && <div className="card muted text-center text-sm">Your cards will show up here as you snap them. ✨</div>}
        <ul className="space-y-2">
          {shown.map((r) => <RowCard key={r.id} row={r} intakeId={intake.id} send={send} />)}
        </ul>
      </section>

      {/* Save */}
      <div className="fixed inset-x-0 bottom-[4.6rem] z-30 px-4 md:bottom-4 md:left-60">
        <div className="mx-auto flex max-w-2xl items-center gap-3 rounded-3xl bg-slate-900 p-3 pl-5 text-white shadow-2xl">
          <div className="min-w-0 flex-1 text-sm">
            {live.length ? <><b>{units} card{units === 1 ? '' : 's'}</b> · worth ~{money(worth)}{checks.length ? <span className="text-zap-300"> · {checks.length} to check</span> : ''}</> : intake.source === 'bought' ? 'Snap the cards you bought' : 'Snap some cards to start'}
          </div>
          <button className="btn-green h-12" onClick={save} disabled={saving || queue > 0 || (!live.length && intake.source !== 'bought')}>
            {saving ? 'Saving…' : queue > 0 ? 'Reading…' : checks.length ? `Check ${checks.length}` : 'Save all'}
          </button>
        </div>
      </div>
      <div className="mt-4 text-center"><button className="btn-ghost h-10 text-sm" onClick={() => nav('/cards')}>I'll finish later (it's saved)</button></div>
    </div>
  );
}

/** One line that says who reads the photos (and what's left), or what to do if nobody can. */
function AiLine({ status }: { status: AiStatus | null }) {
  const own = useOwnAi();
  if (!own.ready || !status) return null;
  if (own.ai?.on) return <p className="mb-3 text-sm font-semibold text-emerald-700 dark:text-emerald-300">🔑 Reading with your own {PROVIDERS[own.ai.provider].name}</p>;
  const price = status.prices.identify;
  if (status.shopAi && status.balance >= price) {
    return <p className="mb-3 text-sm font-semibold">⚡ {status.balance.toLocaleString()} AI credits left <span className="muted font-normal">· {price} per photo with cards</span></p>;
  }
  return (
    <p className="mb-3 rounded-2xl bg-amber-50 p-3 text-sm text-amber-950">
      {status.shopAi ? 'Out of AI credits.' : 'AI card reading is off.'} Photos are still saved and you can search for each card.{' '}
      <Link className="font-bold underline" to="/settings#ai">{status.shopAi ? 'Get credits or connect your own AI' : 'Connect your own AI'}</Link>
    </p>
  );
}

// ---------------- 1. Where are these from? ----------------
function SourcePicker({ intake, send, registerFlush }: { intake: Intake; send: (fn: () => Promise<Intake>) => Promise<Intake | null>; registerFlush: (f: () => Promise<unknown>) => void }) {
  const [open, setOpen] = useState(!intake.rows.length);
  const [cost, setCost] = useState(intake.cost_cents ? centsToInput(intake.cost_cents) : '');
  const [vendor, setVendor] = useState(intake.vendor);
  // Typed purchase details save themselves (no need to tap OK), and are saved before "Save all".
  const latest = useRef({ cost, vendor, intake });
  latest.current = { cost, vendor, intake };
  const flush = useCallback(async () => {
    const { cost: c, vendor: v, intake: it } = latest.current;
    if (it.source !== 'bought') return;
    const cents = c.trim() ? parseMoney(c) : 0;
    if (cents === null || (cents === it.cost_cents && v.trim() === it.vendor)) return;
    await api.put<Intake>(`/api/intakes/${it.id}`, { cost_cents: cents, vendor: v.trim() });
  }, []);
  useEffect(() => { registerFlush(flush); }, [registerFlush, flush]);
  useEffect(() => {
    if (intake.source !== 'bought') return;
    const t = setTimeout(() => {
      const cents = cost.trim() ? parseMoney(cost) : 0;
      if (cents !== null && (cents !== intake.cost_cents || vendor.trim() !== intake.vendor)) send(() => api.put<Intake>(`/api/intakes/${intake.id}`, { cost_cents: cents, vendor: vendor.trim() }));
    }, 700);
    return () => clearTimeout(t);
  }, [cost, vendor]); // eslint-disable-line react-hooks/exhaustive-deps
  const sealed = useData<Item[]>(intake.source === 'opened' ? '/api/items?status=instock' : null);
  const lots = useData<Lot[]>(intake.source === 'lot' ? '/api/lots' : null);
  const put = (patch: Partial<Intake>) => send(() => api.put<Intake>(`/api/intakes/${intake.id}`, patch));
  const src = SOURCES.find((s) => s.id === intake.source);
  const summary = intake.source === 'bought' ? `Bought${intake.cost_cents ? ` for ${money(intake.cost_cents)}` : ''}${intake.vendor ? ` from ${intake.vendor}` : ''}`
    : intake.source === 'opened' ? `Pulled from ${intake.sealed ? `${intake.sealed_qty}× ${intake.sealed.name}` : 'packs'}`
      : intake.source === 'lot' ? `Adding to lot "${intake.lot?.name ?? '…'}"` : src?.label;
  const sealedItems = (sealed.data || []).filter((i) => i.kind === 'sealed' && i.qty > 0);

  return (
    <section className="card mb-4">
      <button className="flex w-full items-center gap-2 text-left" onClick={() => setOpen(!open)} aria-expanded={open}>
        <h2 className="font-black">1 · Where are these from?</h2>
        {!open && <span className="muted ml-1 truncate text-sm">{src?.emoji ?? '📚'} {summary}</span>}
        <ChevronDown className={`ml-auto h-5 w-5 shrink-0 transition ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && (
        <div className="anim-pop mt-3">
          <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Where are these from?">
            {SOURCES.map((s) => (
              <button key={s.id} role="radio" aria-checked={intake.source === s.id} onClick={() => put({ source: s.id })}
                className={`rounded-2xl p-3 text-left ring-1 ring-inset transition active:scale-95 ${intake.source === s.id ? 'bg-brand-600 text-white ring-brand-600' : 'bg-white ring-slate-200 dark:bg-slate-900 dark:ring-slate-700'}`}>
                <span className="text-2xl" aria-hidden>{s.emoji}</span><span className="block text-sm font-bold">{s.label}</span>
              </button>
            ))}
          </div>
          {intake.source === 'lot' ? <p className="muted mt-2 text-sm">Adding to an existing bulk lot. Its cost is re-split to include these cards.</p> : <p className="muted mt-2 text-sm">{src?.hint}</p>}
          {intake.source === 'bought' && (
            <div className="mt-3 grid gap-x-3 sm:grid-cols-2">
              <Field label="I paid (total for all of them)" htmlFor="in-cost"><MoneyInput id="in-cost" value={cost} onChange={setCost} /></Field>
              <Field label="From" htmlFor="in-vendor"><input id="in-vendor" className="input" placeholder="Card show, a friend…" value={vendor} onChange={(e) => setVendor(e.target.value)} /></Field>
              <div className="sm:col-span-2 flex flex-wrap items-center gap-2">
                <span className="text-sm font-semibold">Split the cost:</span>
                {(['value', 'even'] as const).map((m) => <button key={m} aria-pressed={intake.method === m} className={`chip h-9 text-xs ${intake.method === m ? 'chip-on' : 'chip-off'}`} onClick={() => put({ method: m })}>{m === 'value' ? '💎 By card value' : '⚖️ Evenly'}</button>)}
                <button className="btn-primary ml-auto h-10 text-sm" onClick={() => {
                  const c = cost.trim() ? parseMoney(cost) : 0;
                  if (c === null) return;
                  put({ cost_cents: c, vendor: vendor.trim(), date: intake.date || todayStr() }).then((r) => r && setOpen(false));
                }}>OK</button>
              </div>
            </div>
          )}
          {intake.source === 'opened' && (
            <div className="mt-3 grid gap-x-3 sm:grid-cols-[1fr_auto]">
              <Field label="What did you open?" htmlFor="in-sealed">
                <select id="in-sealed" className="input" value={intake.sealed_item_id ?? ''} onChange={(e) => put({ sealed_item_id: e.target.value ? Number(e.target.value) : null })}>
                  <option value="">Pick a sealed product…</option>
                  {sealedItems.map((i) => <option key={i.id} value={i.id}>{i.name} ({i.qty} left · {money(i.cost_cents)} each)</option>)}
                </select>
              </Field>
              <Field label="How many?"><Stepper value={intake.sealed_qty} min={1} max={intake.sealed?.qty || 99} onChange={(n) => put({ sealed_qty: n })} label="How many opened" /></Field>
              {sealed.data && !sealedItems.length && <p className="muted text-sm sm:col-span-2">No sealed products on your shelf yet. Add the box or packs as a card with type "Sealed" first, with what you paid.</p>}
            </div>
          )}
          {intake.source === 'lot' && (
            <Field label="Which lot?" htmlFor="in-lot">
              <select id="in-lot" className="input mt-2" value={intake.lot_id ?? ''} onChange={(e) => put({ source: 'lot', lot_id: e.target.value ? Number(e.target.value) : null })}>
                <option value="">Pick a lot…</option>
                {(lots.data || []).map((l) => <option key={l.id} value={l.id}>{l.name} ({money(l.total_cost_cents)})</option>)}
              </select>
            </Field>
          )}
        </div>
      )}
    </section>
  );
}

function BulkForm({ onAdd }: { onAdd: (name: string, qty: number, eachCents: number) => void }) {
  const { settings } = useApp();
  const [name, setName] = useState('Bulk commons & uncommons');
  const [qty, setQty] = useState(50);
  const [each, setEach] = useState(centsToInput(settings.bulkValueCents ?? 5));
  const eachCents = each.trim() ? parseMoney(each) : 0;
  return (
    <div className="anim-pop mt-3 rounded-2xl bg-slate-50 p-3 dark:bg-slate-800/60">
      <p className="muted mb-2 text-sm">Got a pile of cheap cards? Count them as one line instead of scanning each.</p>
      <div className="flex flex-wrap items-center gap-2">
        <input className="input h-11 min-w-[10rem] flex-1" value={name} onChange={(e) => setName(e.target.value)} aria-label="Bulk name" />
        <Stepper value={qty} min={1} max={10000} onChange={setQty} label="How many bulk cards" />
        <div className="w-28"><MoneyInput ariaLabel="Worth each" value={each} onChange={setEach} placeholder="each" /></div>
        <button className="btn-primary h-11" disabled={!name.trim() || eachCents === null} onClick={() => onAdd(name.trim(), qty, eachCents ?? 0)}>Add</button>
      </div>
      <p className="muted mt-1 text-xs">Worth about {money(eachCents ?? 0)} each. This keeps the purchase cost on your good cards, where it belongs.</p>
    </div>
  );
}

// ---------------- one card in the batch ----------------
function RowCard({ row, intakeId, send }: { row: IntakeRow; intakeId: number; send: (fn: () => Promise<Intake>) => Promise<Intake | null> }) {
  const [open, setOpen] = useState(row.status === 'check');
  const [searching, setSearching] = useState(false);
  const [price, setPrice] = useState(centsToInput(row.price_cents));
  const [name, setName] = useState(row.name);
  useEffect(() => { setPrice(centsToInput(row.price_cents)); }, [row.price_cents]);
  useEffect(() => { setName(row.name); }, [row.name]);
  const url = `/api/intakes/${intakeId}/rows/${row.id}`;
  const put = (patch: Record<string, unknown>) => send(() => api.put<Intake>(url, patch));
  const check = row.status === 'check';
  const others = useMemo(() => row.matches.filter((m) => m.id !== row.catalog_id), [row.matches, row.catalog_id]);
  const conds = CONDITIONS.includes(row.condition) ? CONDITIONS : [row.condition, ...CONDITIONS];

  return (
    <li className={`card p-3 ${check ? 'ring-2 ring-zap-400' : ''}`}>
      <div className="flex gap-3">
        <button className="shrink-0" onClick={() => setOpen(!open)} aria-label={`Details for ${row.name || 'card'}`}>
          <CardThumb src={row.image_url ? row.image_url.replace('/high.webp', '/low.webp') : row.photo} className="h-24 w-[4.3rem]" emoji={row.kind === 'lot' ? '📚' : '🃏'} />
        </button>
        <div className="min-w-0 flex-1">
          <div className="flex items-start gap-2">
            <div className="min-w-0 flex-1">
              <div className="truncate font-bold">{row.name || <span className="text-amber-600">Unknown card</span>}</div>
              <div className="muted truncate text-xs">{[row.set_name, row.card_number, row.rarity, row.variant && row.variant !== 'normal' ? row.variant.replace(/-/g, ' ') : ''].filter(Boolean).join(' · ') || (row.kind === 'lot' ? 'Bulk' : 'Not matched yet')}</div>
            </div>
            {check ? <span className="shrink-0 rounded-full bg-zap-300 px-2 py-0.5 text-[11px] font-bold text-slate-900">👀 Check</span>
              : <span className="shrink-0 rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-bold text-emerald-800 dark:bg-emerald-900 dark:text-emerald-200">✓ Ready</span>}
          </div>
          {row.owned > 0 && <div className="mt-0.5 text-xs font-semibold text-brand-700 dark:text-brand-300">You already have {row.owned}</div>}
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <Stepper value={row.qty} min={1} max={10000} onChange={(n) => put({ qty: n })} label={`How many ${row.name}`} />
            <select aria-label="Condition" className="h-11 rounded-xl bg-slate-100 px-2 text-sm font-semibold dark:bg-slate-800" value={row.condition} onChange={(e) => put({ condition: e.target.value })}>
              {conds.map((c) => <option key={c}>{c}</option>)}
            </select>
            <div className="w-28"><MoneyInput ariaLabel={`Price for ${row.name}`} value={price} onChange={setPrice}
              placeholder="Price" /></div>
            {parseMoney(price) !== row.price_cents && <button className="btn-soft h-11 px-3 text-xs" onClick={() => { const c = price.trim() ? parseMoney(price) : 0; if (c !== null) put({ price_cents: c }); }}>Set</button>}
          </div>
          <div className="muted mt-1 text-[11px]">{row.market_cents != null ? `Market ${money(row.market_cents)}${row.price_locked ? ' · your price' : ''}` : row.kind === 'lot' ? 'Bulk: set a price per card if you like' : 'No market price'}</div>
        </div>
      </div>

      {check && (
        <div className="mt-3 rounded-2xl bg-zap-300/40 p-3 text-sm">
          <div className="font-semibold">{row.name ? <>Is this <b>{row.name}{row.set_name ? ` (${row.set_name})` : ''}</b>?</> : 'Which card is this?'} {row.ai?.notes ? <span className="muted font-normal">· {row.ai.notes}</span> : null}</div>
          <div className="mt-2 flex flex-wrap gap-2">
            {row.name && <button className="btn-green h-10 text-sm" onClick={() => put({ status: 'ready' })}><Check className="h-4 w-4" /> Looks right</button>}
            <button className="btn-soft h-10 text-sm" onClick={() => { setOpen(true); setSearching(true); }}><Search className="h-4 w-4" /> Find it</button>
            <button className="btn-ghost h-10 text-sm" onClick={() => put({ status: 'skipped' })}>Skip</button>
          </div>
        </div>
      )}

      {open && (
        <div className="anim-pop mt-3 space-y-3 border-t border-slate-100 pt-3 dark:border-slate-800">
          {others.length > 0 && (
            <div>
              <div className="mb-1 text-xs font-bold">Other possible matches</div>
              <div className="flex gap-2 overflow-x-auto pb-1">
                {others.map((m) => (
                  <button key={m.id} onClick={() => put({ catalog_id: m.id })} className="flex w-20 shrink-0 flex-col items-center rounded-xl p-1 text-center ring-1 ring-slate-200 dark:ring-slate-700" aria-label={`Use ${m.name} ${m.setName}`}>
                    <CardThumb src={m.imageSmall} className="h-20 w-14" />
                    <span className="line-clamp-1 text-[10px] font-semibold">{m.setName}</span>
                    <span className="text-[10px] font-bold text-emerald-600">{m.marketCents != null ? money(m.marketCents) : '—'}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
          {!row.catalog_id && (
            <div className="flex gap-2">
              <input className="input h-10 flex-1" value={name} onChange={(e) => setName(e.target.value)} placeholder="Type the card name" aria-label="Card name" />
              {name.trim() !== row.name && <button className="btn-soft h-10 text-sm" onClick={() => put({ name: name.trim() })}>Save</button>}
            </div>
          )}
          <button className="text-xs font-bold text-brand-700 underline dark:text-brand-300" onClick={() => setSearching(!searching)}>{searching ? 'Close search' : 'Wrong card? Search the card database'}</button>
          {searching && <CatalogSearch initial={row.ai?.name || row.name} pickLabel="Use" autoFocus={false} onPick={(c) => { put({ catalog_id: c.id }); setSearching(false); }} />}
          <div className="flex items-center gap-3">
            {row.photo && <img src={row.photo} alt="Your photo" className="h-16 w-16 rounded-lg object-cover" />}
            <button className="btn-ghost ml-auto h-9 text-xs" onClick={() => send(() => api.del<Intake>(url))}><Trash2 className="h-4 w-4" /> Remove</button>
          </div>
        </div>
      )}
    </li>
  );
}
