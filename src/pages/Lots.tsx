import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, Camera, ChevronRight, Plus } from 'lucide-react';
import { api, dataChanged, useData } from '../lib/api';
import { useApp } from '../lib/app';
import { centsToInput, money, niceDate, parseMoney, todayStr } from '../lib/format';
import type { Lot } from '../lib/types';
import { DeleteButton, Empty, ErrorBox, Field, Loading, MoneyInput, PageHeader, useToast } from '../components/ui';
import { CardThumb } from '../components/cards';

function Recovered({ lot }: { lot: Lot }) {
  const pct = lot.total_cost_cents > 0 ? Math.min(100, Math.round((lot.money_in_cents / lot.total_cost_cents) * 100)) : 100;
  const paidOff = lot.money_in_cents >= lot.total_cost_cents;
  return (
    <div>
      <div className="h-3 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label="Money earned back">
        <div className={`h-full rounded-full ${paidOff ? 'bg-emerald-500' : 'bg-zap-400'}`} style={{ width: `${Math.max(pct, lot.money_in_cents > 0 ? 3 : 0)}%` }} />
      </div>
      <div className="muted mt-1 text-xs">{paidOff ? `🎉 Paid off! ${money(lot.money_in_cents - lot.total_cost_cents)} profit so far` : `Earned back ${money(lot.money_in_cents)} of ${money(lot.total_cost_cents)} (${pct}%)`}</div>
    </div>
  );
}

export function LotsList() {
  const nav = useNavigate();
  const toast = useToast();
  const { data, error, reload } = useData<Lot[]>('/api/lots');
  const [adding, setAdding] = useState<{ name: string; cost: string; vendor: string } | null>(null);

  async function create() {
    if (!adding) return;
    const cost = parseMoney(adding.cost);
    if (!adding.name.trim()) return toast({ tone: 'bad', text: 'Give the lot a name.' });
    if (cost === null) return toast({ tone: 'bad', text: 'How much did you pay for the whole lot?' });
    try {
      const l = await api.post<Lot>('/api/lots', { name: adding.name.trim(), vendor: adding.vendor, date: todayStr(), total_cost_cents: cost, method: 'value' });
      dataChanged(); nav(`/lots/${l.id}`);
    } catch (e: any) { toast({ tone: 'bad', text: e.message }); }
  }

  return (
    <div>
      <PageHeader title="Bulk lots 📚" subtitle="Bought a big pile of cards for one price? Track it here." right={<button className="btn-primary" onClick={() => setAdding({ name: '', cost: '', vendor: '' })}>+ New lot</button>} />
      {adding && (
        <div className="card anim-pop mb-4">
          <div className="grid gap-x-3 sm:grid-cols-3">
            <Field label="Name" htmlFor="lot-name"><input id="lot-name" className="input" value={adding.name} onChange={(e) => setAdding({ ...adding, name: e.target.value })} placeholder="Garage sale binder" /></Field>
            <Field label="I paid (total)" htmlFor="lot-cost"><MoneyInput id="lot-cost" value={adding.cost} onChange={(v) => setAdding({ ...adding, cost: v })} /></Field>
            <Field label="From" htmlFor="lot-vendor"><input id="lot-vendor" className="input" value={adding.vendor} onChange={(e) => setAdding({ ...adding, vendor: e.target.value })} placeholder="Facebook seller…" /></Field>
          </div>
          <div className="flex gap-2"><button className="btn-primary" onClick={create}>Create lot</button><button className="btn-ghost" onClick={() => setAdding(null)}>Cancel</button></div>
          <p className="muted mt-2 text-sm">This also records the money you spent. Next you'll scan the cards in.</p>
        </div>
      )}
      {error && <ErrorBox text={error} onRetry={reload} />}
      {!data && !error && <Loading />}
      {data && data.length === 0 && !adding && <Empty emoji="📚" title="No bulk lots yet" text="When you buy a binder or a box of cards for one price, make a lot. The app works out what each card really cost you." />}
      <div className="grid gap-3 sm:grid-cols-2">
        {(data || []).map((l) => (
          <Link key={l.id} to={`/lots/${l.id}`} className="card block transition active:scale-[.98]">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0"><div className="truncate font-black">{l.name}</div><div className="muted text-sm">{niceDate(l.date)}{l.vendor ? ` · ${l.vendor}` : ''} · {l.item_count} cards</div></div>
              <ChevronRight className="h-5 w-5 shrink-0" />
            </div>
            <div className="mt-3"><Recovered lot={l} /></div>
            <div className="muted mt-2 text-xs">{l.units_left} left (~{money(l.value_left_cents)}) · {l.units_sold} sold</div>
          </Link>
        ))}
      </div>
    </div>
  );
}

export function LotDetail() {
  const { id } = useParams();
  const nav = useNavigate();
  const toast = useToast();
  const { open } = useApp();
  const { data: lot, error, reload } = useData<Lot>(`/api/lots/${id}`);
  const [form, setForm] = useState<{ name: string; cost: string; method: 'value' | 'even'; vendor: string; date: string; notes: string } | null>(null);
  useEffect(() => { if (lot) setForm({ name: lot.name, cost: centsToInput(lot.total_cost_cents), method: lot.method, vendor: lot.vendor, date: lot.date, notes: lot.notes }); }, [lot?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  async function save(patch?: Partial<NonNullable<typeof form>>) {
    if (!form || !lot) return;
    const f = { ...form, ...patch };
    const cost = parseMoney(f.cost);
    if (cost === null) return toast({ tone: 'bad', text: 'Price must be a number.' });
    try {
      await api.put(`/api/lots/${lot.id}`, { name: f.name.trim() || lot.name, date: f.date, vendor: f.vendor, total_cost_cents: cost, method: f.method, notes: f.notes });
      setForm(f); dataChanged(); toast({ tone: 'good', text: 'Lot updated. Card costs re-split ✅' });
    } catch (e: any) { toast({ tone: 'bad', text: e.message }); }
  }
  async function remove() {
    if (!lot) return;
    try { await api.del(`/api/lots/${lot.id}`); dataChanged(); toast({ tone: 'info', text: 'Lot removed. Cards and the purchase are still saved.' }); nav('/lots'); } catch (e: any) { toast({ tone: 'bad', text: e.message }); }
  }

  if (error) return <div><Link to="/lots" className="btn-ghost -ml-3 mb-2 h-10 px-3 text-sm"><ArrowLeft className="h-4 w-4" /> Lots</Link><ErrorBox text={error} onRetry={reload} /></div>;
  if (!lot || !form) return <Loading />;
  const allocated = (lot.items || []).reduce((a, i) => a + i.cost_cents * (i.qty + (i.sold_qty || 0)), 0);

  return (
    <div>
      <Link to="/lots" className="btn-ghost -ml-3 mb-2 h-10 px-3 text-sm"><ArrowLeft className="h-4 w-4" /> Lots</Link>
      <h1 className="text-3xl font-black tracking-tight">{lot.name}</h1>
      <p className="muted mb-3">{niceDate(lot.date, true)}{lot.vendor ? ` · from ${lot.vendor}` : ''}</p>
      <div className="card mb-4"><Recovered lot={lot} /></div>

      <div className="mb-4 grid grid-cols-2 gap-3">
        <Link to={`/scan?lot=${lot.id}`} className="btn bg-gradient-to-r from-brand-600 to-fuchsia-500 text-white shadow-md"><Camera className="h-5 w-5" /> Scan cards in</Link>
        <button className="btn-soft" onClick={() => open.item(undefined, { lotId: lot.id })}><Plus className="h-5 w-5" /> Add a card</button>
      </div>

      <div className="card mb-4">
        <div className="grid gap-x-3 sm:grid-cols-2">
          <Field label="I paid for the whole lot" htmlFor="lot-total"><MoneyInput id="lot-total" value={form.cost} onChange={(v) => setForm({ ...form, cost: v })} /></Field>
          <Field label="Split the cost">
            <div className="flex gap-2">
              {(['value', 'even'] as const).map((m) => (
                <button key={m} aria-pressed={form.method === m} className={`chip ${form.method === m ? 'chip-on' : 'chip-off'}`} onClick={() => save({ method: m })}>
                  {m === 'value' ? '💎 By card value' : '⚖️ Evenly'}
                </button>
              ))}
            </div>
          </Field>
        </div>
        <button className="btn-primary h-11" onClick={() => save()}>Save</button>
        <p className="muted mt-2 text-sm">
          {form.method === 'value' ? 'A $30 card carries 30× more of the cost than a $1 card. This is what pros do.' : 'Every card gets the same share of the cost.'}
          {' '}Split so far: {money(allocated)} of {money(lot.total_cost_cents)}.
        </p>
      </div>

      <h2 className="mb-2 text-lg font-black">Cards in this lot ({lot.items?.length ?? 0})</h2>
      {lot.items && lot.items.length === 0 && <div className="card"><Empty emoji="📷" title="No cards yet" text="Scan the cards in. Their cost is worked out automatically." /></div>}
      <div className="card p-1.5">
        {(lot.items || []).map((i) => (
          <button key={i.id} className="row" onClick={() => open.item(i)}>
            <CardThumb src={i.photos?.[0] || i.image_url} className="h-14 w-10" />
            <span className="min-w-0 flex-1">
              <span className="block truncate font-semibold">{i.name}</span>
              <span className="muted block truncate text-xs">{[i.set_name, i.condition, `×${i.qty} left`, i.sold_qty ? `${i.sold_qty} sold` : ''].filter(Boolean).join(' · ')}</span>
            </span>
            <span className="text-right text-sm">
              <span className="block font-bold">cost {money(i.cost_cents)}</span>
              <span className="block text-xs text-emerald-600 dark:text-emerald-400">{i.market_cents != null ? `worth ${money(i.market_cents)}` : i.price_cents ? `ask ${money(i.price_cents)}` : 'no price'}</span>
            </span>
          </button>
        ))}
      </div>
      <div className="mt-6 flex justify-center"><DeleteButton label="Delete lot (keeps the cards)" onDelete={remove} /></div>
    </div>
  );
}
