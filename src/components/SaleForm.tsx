import { useEffect, useMemo, useRef, useState } from 'react';
import { Search, Trash2 } from 'lucide-react';
import { api, dataChanged, useData } from '../lib/api';
import { useApp } from '../lib/app';
import { calcFees, centsToInput, money, parseMoney, todayStr } from '../lib/format';
import type { Item, Sale, SaleLine, Show } from '../lib/types';
import { DeleteButton, Field, MoneyInput, More, Sheet, Stepper, useToast } from './ui';
import type { SalePreset } from '../lib/app';

type Line = SaleLine & { key: string; max?: number; price_cents?: number };

export function SaleForm({ open, onClose, edit, preset }: { open: boolean; onClose: () => void; edit?: Sale; preset?: SalePreset }) {
  const { settings } = useApp();
  const toast = useToast();
  const items = useData<Item[]>(open ? '/api/items?status=all' : null);
  const shows = useData<Show[]>(open ? '/api/shows' : null);

  const [lines, setLines] = useState<Line[]>([]);
  const [search, setSearch] = useState('');
  const [price, setPrice] = useState('');
  const [priceTouched, setPriceTouched] = useState(false);
  const [platform, setPlatform] = useState('whatnot');
  const [date, setDate] = useState(todayStr());
  const [showId, setShowId] = useState<number | null>(null);
  const [buyer, setBuyer] = useState('');
  const [notes, setNotes] = useState('');
  const [shipIn, setShipIn] = useState('');
  const [shipOut, setShipOut] = useState('');
  const [feeOverride, setFeeOverride] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const loadedFor = useRef<string>('');

  // Reset the form every time it opens.
  useEffect(() => {
    if (!open) { loadedFor.current = ''; return; }
    const key = edit ? `edit-${edit.id}` : `new-${preset?.item?.id ?? ''}-${preset?.showId ?? ''}`;
    if (loadedFor.current === key) return;
    loadedFor.current = key;
    setError(''); setSearch(''); setSaving(false);
    if (edit) {
      setLines((edit.items || []).map((l, i) => ({ ...l, key: `l${i}` })));
      setPrice(centsToInput(edit.price_cents)); setPriceTouched(true);
      setPlatform(edit.platform); setDate(edit.date); setShowId(edit.show_id);
      setBuyer(edit.buyer); setNotes(edit.notes);
      setShipIn(edit.shipping_charged_cents ? centsToInput(edit.shipping_charged_cents) : '');
      setShipOut(edit.shipping_cost_cents ? centsToInput(edit.shipping_cost_cents) : '');
      setFeeOverride(centsToInput(edit.fees_cents));
    } else {
      const it = preset?.item;
      setLines(it ? [{ key: 'l0', item_id: it.id, name: it.name, qty: 1, unit_cost_cents: it.cost_cents, max: it.qty, price_cents: it.price_cents }] : []);
      setPrice(it?.price_cents ? centsToInput(it.price_cents) : ''); setPriceTouched(false);
      setPlatform(preset?.platform || settings.platforms[0]?.id || 'whatnot');
      setDate(preset?.date || todayStr()); setShowId(preset?.showId ?? null);
      setBuyer(''); setNotes(''); setShipIn(''); setShipOut(''); setFeeOverride(null);
    }
  }, [open, edit, preset, settings.platforms]);

  // How many of each card can be sold (when editing, the cards in this sale count as available).
  const available = useMemo(() => {
    const m = new Map<number, number>();
    for (const it of items.data || []) m.set(it.id, it.qty);
    for (const l of edit?.items || []) if (l.item_id) m.set(l.item_id, (m.get(l.item_id) || 0) + l.qty);
    return m;
  }, [items.data, edit]);

  const matches = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return [];
    return (items.data || [])
      .filter((it) => (available.get(it.id) || 0) > 0 && !lines.some((l) => l.item_id === it.id))
      .filter((it) => `${it.name} ${it.set_name} ${it.card_number} ${it.location}`.toLowerCase().includes(q))
      .slice(0, 6);
  }, [search, items.data, available, lines]);

  // Until the price is typed by hand, keep it equal to the cards' "sell for" prices.
  function changeLines(next: Line[]) {
    setLines(next);
    if (!priceTouched && !edit) {
      const auto = next.reduce((a, l) => a + (l.price_cents || 0) * l.qty, 0);
      setPrice(auto ? centsToInput(auto) : '');
    }
  }

  const priceCents = parseMoney(price);
  const shipInCents = parseMoney(shipIn) ?? 0;
  const shipOutCents = parseMoney(shipOut) ?? 0;
  const plat = settings.platforms.find((p) => p.id === platform);
  const autoFee = calcFees(plat, priceCents ?? 0, shipInCents);
  const feeCents = feeOverride !== null ? parseMoney(feeOverride) ?? 0 : autoFee;
  const cogs = lines.reduce((a, l) => a + l.qty * (l.unit_cost_cents || 0), 0);
  const net = (priceCents ?? 0) + shipInCents - feeCents - shipOutCents;
  const profit = net - cogs;

  function addItem(it: Item) {
    changeLines([...lines, { key: `i${it.id}-${Date.now()}`, item_id: it.id, name: it.name, qty: 1, unit_cost_cents: it.cost_cents, max: available.get(it.id), price_cents: it.price_cents }]);
    setSearch('');
  }
  function addFree() {
    const name = search.trim();
    if (!name) return;
    changeLines([...lines, { key: `f${Date.now()}`, item_id: null, name, qty: 1, unit_cost_cents: 0 }]);
    setSearch('');
  }
  const updateLine = (key: string, patch: Partial<Line>) => changeLines(lines.map((l) => (l.key === key ? { ...l, ...patch } : l)));

  async function save() {
    setError('');
    let finalLines = lines;
    if (search.trim()) {
      finalLines = [...lines, { key: 'x', item_id: null, name: search.trim(), qty: 1, unit_cost_cents: 0 }];
    }
    if (finalLines.length === 0) return setError('What did you sell? Search your cards or type a name.');
    if (priceCents === null) return setError('How much did it sell for? (Put 0 for a giveaway.)');
    if (priceCents < 0) return setError("Price can't be negative.");
    if (feeOverride !== null && parseMoney(feeOverride) === null) return setError('Fees must be a number (or 0).');
    for (const l of finalLines) {
      if (l.item_id && l.qty > (available.get(l.item_id) ?? 0)) return setError(`You only have ${available.get(l.item_id) ?? 0} of "${l.name}".`);
    }
    const body = {
      date, platform, show_id: showId, buyer, notes, title: '',
      price_cents: priceCents, shipping_charged_cents: shipInCents, shipping_cost_cents: shipOutCents, fees_cents: Math.max(0, feeCents),
      items: finalLines.map((l) => ({ item_id: l.item_id, name: l.name, qty: l.qty, unit_cost_cents: l.item_id ? undefined : l.unit_cost_cents })),
    };
    setSaving(true);
    try {
      const out = edit ? await api.put<Sale>(`/api/sales/${edit.id}`, body) : await api.post<Sale>('/api/sales', body);
      dataChanged();
      onClose();
      toast({ tone: 'good', text: edit ? 'Sale updated ✅' : out.profit_cents >= 0 ? `Sold! ${money(out.profit_cents, { sign: true })} profit 🎉` : `Saved. That one lost ${money(-out.profit_cents)} 😬` });
    } catch (e: any) {
      setError(e.message);
    } finally {
      setSaving(false);
    }
  }

  async function remove() {
    if (!edit) return;
    try {
      await api.del(`/api/sales/${edit.id}`);
      dataChanged(); onClose();
      toast({ tone: 'info', text: 'Sale deleted. Cards are back in stock.' });
    } catch (e: any) { setError(e.message); }
  }

  const plannedShows = (shows.data || []).filter((s) => s.status === 'planned' || s.id === showId);

  return (
    <Sheet open={open} onClose={onClose} title={edit ? 'Edit sale' : 'I sold something 💰'}
      footer={
        <div className="flex gap-2 pb-1">
          {edit && <DeleteButton onDelete={remove} />}
          <button className="btn-green flex-1 text-lg" onClick={save} disabled={saving}>{saving ? 'Saving…' : edit ? 'Save changes' : 'Save sale'}</button>
        </div>
      }>
      <Field label="What did you sell?" htmlFor="sale-search">
        {lines.length > 0 && (
          <ul className="mb-2 space-y-2">
            {lines.map((l) => (
              <li key={l.key} className="flex items-center gap-2 rounded-2xl bg-brand-50 p-2 pl-3 dark:bg-brand-950/40">
                <div className="min-w-0 flex-1">
                  <div className="truncate font-bold">{l.name}</div>
                  <div className="muted text-xs">{l.item_id ? `From your cards · cost ${money(l.unit_cost_cents)} each` : 'Not from your card list'}</div>
                </div>
                <Stepper value={l.qty} min={1} max={l.item_id ? (available.get(l.item_id) ?? 1) : 9999} onChange={(n) => updateLine(l.key, { qty: n })} label={`How many ${l.name}`} />
                <button type="button" className="btn-ghost h-10 w-10 rounded-xl p-0" aria-label={`Remove ${l.name}`} onClick={() => changeLines(lines.filter((x) => x.key !== l.key))}>
                  <Trash2 className="h-5 w-5" />
                </button>
              </li>
            ))}
          </ul>
        )}
        <div className="relative">
          <Search className="pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-slate-400" />
          <input id="sale-search" className="input pl-11" placeholder={lines.length ? 'Add another card…' : 'Search your cards or type a name'}
            value={search} onChange={(e) => setSearch(e.target.value)} autoComplete="off" {...(!preset?.item && !edit ? { 'data-autofocus': true } : {})}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); if (matches[0]) addItem(matches[0]); else addFree(); } }} />
        </div>
        {search.trim() && (
          <div className="mt-2 overflow-hidden rounded-2xl ring-1 ring-slate-200 dark:ring-slate-700">
            {matches.map((it) => (
              <button key={it.id} type="button" className="row rounded-none" onClick={() => addItem(it)}>
                <span className="text-xl" aria-hidden>🃏</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-semibold">{it.name}</span>
                  <span className="muted block truncate text-xs">{[it.set_name, it.condition, `${available.get(it.id)} in stock`].filter(Boolean).join(' · ')}</span>
                </span>
                {it.price_cents > 0 && <span className="font-bold">{money(it.price_cents)}</span>}
              </button>
            ))}
            <button type="button" className="row rounded-none" onClick={addFree}>
              <span className="text-xl" aria-hidden>✍️</span>
              <span className="font-semibold">Use “{search.trim()}” <span className="muted font-normal">(not in my card list)</span></span>
            </button>
          </div>
        )}
      </Field>

      <Field label="Sold for (total)" htmlFor="sale-price">
        <MoneyInput id="sale-price" big value={price} onChange={(v) => { setPrice(v); setPriceTouched(true); }} autoFocus={Boolean(preset?.item)} />
      </Field>

      <Field label="Where?">
        <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Platform">
          {settings.platforms.map((p) => (
            <button key={p.id} type="button" role="radio" aria-checked={platform === p.id}
              className={`chip ${platform === p.id ? 'chip-on' : 'chip-off'}`} onClick={() => { setPlatform(p.id); if (!edit) setFeeOverride(null); }}>{p.name}</button>
          ))}
        </div>
      </Field>

      <div className="mb-4 rounded-3xl bg-emerald-50 p-4 dark:bg-emerald-950/40" aria-live="polite">
        <div className="flex justify-between text-sm"><span className="muted">{plat?.name ?? 'Platform'} fees</span>
          <span className="font-semibold">
            {feeOverride === null ? (
              <>−{money(feeCents)} <button type="button" className="ml-1 font-bold text-brand-700 underline dark:text-brand-300" onClick={() => setFeeOverride(centsToInput(autoFee))}>change</button></>
            ) : (
              <span className="inline-flex items-center gap-1">−<input aria-label="Fees" inputMode="decimal" className="h-9 w-24 rounded-xl bg-white px-2 text-right font-semibold ring-1 ring-slate-200 dark:bg-slate-900 dark:ring-slate-700" value={feeOverride} onChange={(e) => setFeeOverride(e.target.value)} />
                <button type="button" className="ml-1 text-xs font-bold text-brand-700 underline dark:text-brand-300" onClick={() => setFeeOverride(null)}>auto</button></span>
            )}
          </span>
        </div>
        {(shipInCents > 0 || shipOutCents > 0) && (
          <div className="mt-1 flex justify-between text-sm"><span className="muted">Shipping (charged − paid)</span><span className="font-semibold">{money(shipInCents - shipOutCents, { sign: true })}</span></div>
        )}
        <div className="mt-1 flex justify-between text-sm"><span className="muted">You get paid</span><span className="font-semibold">{money(net)}</span></div>
        <div className="mt-1 flex justify-between text-sm"><span className="muted">Cards cost you</span><span className="font-semibold">−{money(cogs)}</span></div>
        <div className="mt-2 flex items-baseline justify-between border-t border-emerald-200 pt-2 dark:border-emerald-900">
          <span className="font-bold">Profit</span>
          <span className={`text-2xl font-black ${profit >= 0 ? 'pos' : 'neg'}`}>{money(profit, { sign: true })}</span>
        </div>
      </div>

      <More defaultOpen={Boolean(edit && (edit.buyer || edit.notes || edit.shipping_charged_cents || edit.shipping_cost_cents || edit.show_id))}>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Date" htmlFor="sale-date"><input id="sale-date" type="date" className="input" value={date} onChange={(e) => setDate(e.target.value || todayStr())} /></Field>
          <Field label="Buyer" htmlFor="sale-buyer"><input id="sale-buyer" className="input" value={buyer} onChange={(e) => setBuyer(e.target.value)} placeholder="@username" /></Field>
          <Field label="Shipping buyer paid" htmlFor="sale-shipin"><MoneyInput id="sale-shipin" value={shipIn} onChange={setShipIn} /></Field>
          <Field label="Shipping I paid" htmlFor="sale-shipout"><MoneyInput id="sale-shipout" value={shipOut} onChange={setShipOut} /></Field>
        </div>
        {lines.some((l) => !l.item_id) && (
          <div className="mb-4">
            <div className="label">What did these cost you?</div>
            {lines.filter((l) => !l.item_id).map((l) => (
              <div key={l.key} className="mb-2 flex items-center gap-2">
                <span className="min-w-0 flex-1 truncate text-sm">{l.name} <span className="muted">(each)</span></span>
                <div className="w-32"><MoneyInput ariaLabel={`Cost of ${l.name}`} value={centsToInput(l.unit_cost_cents)} onChange={(v) => updateLine(l.key, { unit_cost_cents: parseMoney(v) ?? 0 })} /></div>
              </div>
            ))}
          </div>
        )}
        <Field label="Part of a show?" htmlFor="sale-show">
          <select id="sale-show" className="input" value={showId ?? ''} onChange={(e) => setShowId(e.target.value ? Number(e.target.value) : null)}>
            <option value="">No show</option>
            {plannedShows.map((s) => <option key={s.id} value={s.id}>{s.title} ({s.date})</option>)}
          </select>
        </Field>
        <Field label="Notes" htmlFor="sale-notes"><textarea id="sale-notes" className="input" value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
      </More>

      {error && <p role="alert" className="mb-2 rounded-2xl bg-rose-50 p-3 font-semibold text-rose-700 dark:bg-rose-950 dark:text-rose-300">{error}</p>}
    </Sheet>
  );
}
