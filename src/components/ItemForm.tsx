import { useEffect, useState } from 'react';
import { Sparkles, Search } from 'lucide-react';
import { api, dataChanged, useData } from '../lib/api';
import { useApp } from '../lib/app';
import { breakEven, calcFees, centsToInput, money, parseMoney } from '../lib/format';
import { CONDITIONS, KINDS, type AiCard, type CatalogCard, type IdentifyResult, type Item, type Lot } from '../lib/types';
import { Chips, DeleteButton, Field, MoneyInput, More, Sheet, Stepper, useToast } from './ui';
import { CardThumb, CatalogSearch, PhotoStrip, PriceCompare } from './cards';
import { ownReading } from '../lib/ownAi';

type Form = {
  name: string; set_name: string; card_number: string; kind: string; condition: string; qty: number; cost: string; price: string;
  location: string; image_url: string; notes: string; photos: string[]; catalog_id: string; rarity: string; market_cents: number | null; lot_id: number | null;
};
const blank = (): Form => ({ name: '', set_name: '', card_number: '', kind: 'single', condition: 'NM', qty: 1, cost: '', price: '', location: '', image_url: '', notes: '', photos: [], catalog_id: '', rarity: '', market_cents: null, lot_id: null });

export function applyCatalog(f: Form, c: CatalogCard): Form {
  return {
    ...f,
    name: c.name, set_name: c.setName, card_number: c.setTotal ? `${c.number}/${c.setTotal}` : c.number, rarity: c.rarity,
    catalog_id: c.id, image_url: c.image, market_cents: c.marketCents,
    price: f.price || (c.marketCents ? centsToInput(c.marketCents) : ''),
  };
}
export function applyAi(f: Form, a: AiCard): Form {
  const graded = a.is_graded && a.grading_company;
  return {
    ...f,
    name: f.name || a.name, set_name: f.set_name || a.set_name, card_number: f.card_number || a.card_number,
    kind: graded ? 'graded' : a.category === 'sealed' ? 'sealed' : f.kind,
    condition: graded ? `${a.grading_company} ${a.grade}`.trim() : CONDITIONS.includes(a.condition_guess) ? a.condition_guess : f.condition,
    notes: f.notes || a.notes,
  };
}

export function ItemForm({ open, onClose, edit, preset }: { open: boolean; onClose: () => void; edit?: Item; preset?: { lotId?: number; card?: CatalogCard } }) {
  const toast = useToast();
  const { open: opener, settings } = useApp();
  const [f, setF] = useState<Form>(blank());
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [finding, setFinding] = useState(false);
  const [aiBusy, setAiBusy] = useState(false);
  const [aiResult, setAiResult] = useState<IdentifyResult | null>(null);
  const [linked, setLinked] = useState<CatalogCard | null>(null);
  const [detail, setDetail] = useState<Item | null>(null);
  const lots = useData<Lot[]>(open ? '/api/lots' : null);
  const set = (p: Partial<Form>) => setF((x) => ({ ...x, ...p }));

  useEffect(() => {
    if (!open) return;
    setError(''); setSaving(false); setFinding(false); setAiResult(null); setLinked(null); setDetail(null);
    if (edit) {
      setF({
        name: edit.name, set_name: edit.set_name, card_number: edit.card_number, kind: edit.kind, condition: edit.condition, qty: edit.qty,
        cost: centsToInput(edit.cost_cents), price: centsToInput(edit.price_cents), location: edit.location, image_url: edit.image_url, notes: edit.notes,
        photos: edit.photos || [], catalog_id: edit.catalog_id || '', rarity: edit.rarity || '', market_cents: edit.market_cents ?? null, lot_id: edit.lot_id ?? null,
      });
      api.get<Item>(`/api/items/${edit.id}`).then(setDetail).catch(() => {});
      if (edit.catalog_id) api.get<CatalogCard>(`/api/catalog/card/${encodeURIComponent(edit.catalog_id)}`).then(setLinked).catch(() => {});
    } else {
      let start = { ...blank(), lot_id: preset?.lotId ?? null };
      if (preset?.card) { start = applyCatalog(start, preset.card); setLinked(preset.card); }
      setF(start);
    }
  }, [open, edit, preset]);

  const graded = f.kind === 'graded';
  const isPack = f.kind === 'pack';
  const plat = settings.platforms.find((p) => p.id === settings.defaultPlatform) || settings.platforms[0];
  const costC = parseMoney(f.cost) ?? 0;
  const priceC = parseMoney(f.price) ?? 0;
  const inLot = Boolean(f.lot_id);

  function pickCard(c: CatalogCard) {
    setF((x) => applyCatalog(x, c));
    setLinked(c); setFinding(false); setAiResult(null);
  }

  async function identify() {
    if (!f.photos[0]) { toast({ tone: 'info', text: 'Take a photo of the card first 📷' }); return; }
    setAiBusy(true); setError('');
    try {
      const own = await ownReading({ url: f.photos[0] });
      const r = await api.post<IdentifyResult>('/api/ai/identify', { photo: f.photos[0], own: own ?? undefined });
      if (!r.cards.length) { toast({ tone: 'info', text: "The AI didn't see a card. Try a closer, brighter photo." }); return; }
      const first = r.cards[0];
      setF((x) => applyAi(x, first.ai));
      if (first.matches.length === 1 || (first.matches[0]?.score ?? 0) >= 12) pickCard(first.matches[0]);
      else setAiResult(r);
      const cost = own ? 'read by your AI' : r.credits ? `${r.credits} credits` : 'free';
      toast({ tone: 'good', text: r.cards.length > 1
        ? `Found ${first.ai.name} ✨ (+${r.cards.length - 1} more in the photo: use "Scan cards" for many) · ${cost}`
        : `Found ${first.ai.name} ✨ · ${cost}` });
    } catch (e: any) { setError(e.message); } finally { setAiBusy(false); }
  }

  async function save(again = false) {
    setError('');
    if (!f.name.trim()) return setError('Give it a name.');
    const cost = f.cost.trim() ? parseMoney(f.cost) : 0;
    const price = f.price.trim() ? parseMoney(f.price) : 0;
    if (cost === null || price === null) return setError('Prices must be numbers.');
    if (f.image_url && !/^https?:\/\//i.test(f.image_url)) return setError('Picture link must start with http:// or https://');
    setSaving(true);
    try {
      const { cost: _c, price: _p, ...rest } = f;
      const body = { ...rest, name: f.name.trim(), condition: f.condition || (isPack ? '' : 'NM'), cost_cents: cost, price_cents: price };
      if (edit) await api.put(`/api/items/${edit.id}`, body); else await api.post('/api/items', body);
      dataChanged();
      toast({ tone: 'good', text: edit ? 'Card updated ✅' : `${f.name.trim()} added 🃏` });
      if (again) {
        setF({ ...blank(), lot_id: f.lot_id, location: f.location });
        setLinked(null); setAiResult(null);
        document.getElementById('item-name')?.focus();
      } else onClose();
    } catch (e: any) { setError(e.message); } finally { setSaving(false); }
  }
  async function remove() {
    if (!edit) return;
    try { await api.del(`/api/items/${edit.id}`); dataChanged(); onClose(); toast({ tone: 'info', text: isPack ? 'Pack removed. Its cards are back on the shelf.' : 'Card removed from your list.' }); } catch (e: any) { setError(e.message); }
  }
  async function unpack() {
    if (!edit) return;
    try { await api.post(`/api/packs/${edit.id}/unpack`); dataChanged(); onClose(); toast({ tone: 'good', text: 'Unpacked! Cards are back on the shelf 📦' }); } catch (e: any) { setError(e.message); }
  }

  return (
    <Sheet open={open} onClose={onClose} title={edit ? (isPack ? 'Edit pack' : 'Edit card') : 'Add a card 🃏'}
      footer={
        <div className="flex gap-2 pb-1">
          {edit ? <DeleteButton onDelete={remove} /> : <button className="btn-soft" onClick={() => save(true)} disabled={saving}>Save + add another</button>}
          <button className="btn-primary flex-1 text-lg" onClick={() => save(false)} disabled={saving}>{saving ? 'Saving…' : 'Save'}</button>
        </div>
      }>
      {edit && edit.qty > 0 && (
        <button type="button" className="btn-green mb-4 w-full" onClick={() => { onClose(); setTimeout(() => opener.sale({ preset: { item: edit } }), 50); }}>💰 Sell this {isPack ? 'pack' : 'card'}</button>
      )}

      {!isPack && (
        <>
          <PhotoStrip photos={f.photos} onChange={(photos) => set({ photos })} />
          <div className="mb-4 grid grid-cols-2 gap-2">
            <button type="button" className="btn bg-gradient-to-r from-brand-600 to-fuchsia-500 text-white shadow-md" onClick={identify} disabled={aiBusy}>
              <Sparkles className="h-5 w-5" /> {aiBusy ? 'Looking…' : 'Identify with AI'}
            </button>
            <button type="button" className="btn-soft" onClick={() => setFinding((v) => !v)} aria-expanded={finding}><Search className="h-5 w-5" /> Find card</button>
          </div>
          {aiResult && aiResult.cards[0] && (
            <div className="anim-pop mb-4 rounded-2xl bg-brand-50 p-3 dark:bg-brand-950/40">
              <div className="mb-2 text-sm font-bold">Which one is it? <span className="muted font-normal">(AI read: {aiResult.cards[0].ai.name} {aiResult.cards[0].ai.card_number})</span></div>
              <div className="grid grid-cols-4 gap-2">
                {aiResult.cards[0].matches.map((m) => (
                  <button key={m.id} type="button" onClick={() => pickCard(m)} className="flex flex-col items-center rounded-xl p-1 text-center ring-1 ring-slate-200 hover:bg-white dark:ring-slate-700" aria-label={`Pick ${m.name} ${m.setName}`}>
                    <CardThumb src={m.imageSmall} className="h-24 w-[4.3rem]" />
                    <span className="line-clamp-1 text-[11px] font-semibold">{m.setName}</span>
                    <span className="text-[11px] font-bold text-emerald-600">{m.marketCents != null ? money(m.marketCents) : '—'}</span>
                  </button>
                ))}
              </div>
              <button type="button" className="mt-2 text-sm font-bold text-brand-700 underline dark:text-brand-300" onClick={() => setAiResult(null)}>None of these, keep what the AI read</button>
            </div>
          )}
          {finding && <div className="anim-pop mb-4 rounded-2xl bg-slate-50 p-3 dark:bg-slate-800/60"><CatalogSearch onPick={pickCard} initial={f.name} /></div>}
          {linked && (
            <div className="mb-4 flex gap-3 rounded-2xl bg-emerald-50 p-3 dark:bg-emerald-950/40">
              <CardThumb src={linked.imageSmall} className="h-24 w-[4.3rem]" />
              <div className="min-w-0 flex-1 text-sm">
                <div className="font-bold">{linked.name} · {linked.setName} {linked.number}{linked.setTotal ? `/${linked.setTotal}` : ''}</div>
                <div className="muted">{linked.rarity}</div>
                <div className="mt-1">Market price: <b className="text-emerald-700 dark:text-emerald-400">{linked.marketCents != null ? money(linked.marketCents) : 'unknown'}</b></div>
                <button type="button" className="mt-1 text-xs font-bold text-brand-700 underline dark:text-brand-300" onClick={() => { setLinked(null); set({ catalog_id: '', market_cents: null }); }}>Unlink</button>
              </div>
            </div>
          )}
        </>
      )}

      <Field label={isPack ? 'Pack name' : 'Card name'} htmlFor="item-name">
        <input id="item-name" className="input" {...(!f.photos.length ? { 'data-autofocus': true } : {})} value={f.name} onChange={(e) => set({ name: e.target.value })} placeholder="e.g. Pikachu VMAX" />
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Sell for (each)" htmlFor="item-price"><MoneyInput id="item-price" value={f.price} onChange={(v) => set({ price: v })} /></Field>
        <Field label={inLot ? 'Cost (from lot)' : 'I paid (each)'} htmlFor="item-cost" hint={inLot ? 'Worked out from the lot' : undefined}>
          <MoneyInput id="item-cost" value={f.cost} onChange={(v) => set({ cost: v })} />
        </Field>
      </div>
      {costC > 0 && plat && (
        <p className="muted -mt-2 mb-4 text-sm">Don't sell below <b className="text-slate-900 dark:text-white">{money(breakEven(costC, plat))}</b> on {plat.name}, or fees eat your profit.
          {priceC > 0 && (() => { const p = priceC - costC - calcFees(plat, priceC, 0); return <> At {money(priceC)} you'd make about <b className={p >= 0 ? 'pos' : 'neg'}>{money(p, { sign: true })}</b>.</>; })()}
        </p>
      )}
      <Field label="How many?"><Stepper value={f.qty} onChange={(n) => set({ qty: n })} label="Quantity" /></Field>
      {!isPack && (
        <Field label="Type"><Chips label="Type" options={KINDS.filter((k) => k.id !== 'pack')} value={f.kind} onChange={(v) => set({ kind: v, condition: v === 'graded' ? (/^(PSA|CGC|BGS|SGC)/.test(f.condition) ? f.condition : 'PSA 10') : CONDITIONS.includes(f.condition) ? f.condition : 'NM' })} /></Field>
      )}
      {graded ? (
        <Field label="Grade" htmlFor="item-grade"><input id="item-grade" className="input" value={f.condition} onChange={(e) => set({ condition: e.target.value })} placeholder="PSA 10, CGC 9.5…" /></Field>
      ) : (f.kind === 'single' || f.kind === 'lot') ? (
        <Field label="Condition"><Chips label="Condition" options={CONDITIONS.map((c) => ({ id: c, label: c }))} value={f.condition} onChange={(v) => set({ condition: v })} /></Field>
      ) : null}

      {isPack && detail?.pack && (
        <div className="mb-4 rounded-2xl bg-slate-50 p-3 text-sm dark:bg-slate-800/60">
          <div className="mb-1 font-bold">🎴 In each pack</div>
          {detail.pack.map((c) => <div key={c.id} className="flex justify-between"><span>{c.qty}× {c.name}</span><span className="muted">{money(c.unit_cost_cents * c.qty)}</span></div>)}
          {edit && edit.qty > 0 && <button type="button" className="btn-soft mt-3 h-10 w-full text-sm" onClick={unpack}>📦 Unpack: put the cards back on the shelf</button>}
        </div>
      )}

      <More defaultOpen={Boolean(edit && (edit.set_name || edit.location || edit.notes || edit.lot_id))}>
        {!isPack && (
          <div className="grid grid-cols-2 gap-3">
            <Field label="Set" htmlFor="item-set"><input id="item-set" className="input" value={f.set_name} onChange={(e) => set({ set_name: e.target.value })} placeholder="Obsidian Flames" /></Field>
            <Field label="Card #" htmlFor="item-num"><input id="item-num" className="input" value={f.card_number} onChange={(e) => set({ card_number: e.target.value })} placeholder="125/197" /></Field>
          </div>
        )}
        <Field label="Where is it stored?" htmlFor="item-loc"><input id="item-loc" className="input" value={f.location} onChange={(e) => set({ location: e.target.value })} placeholder="Binder 2, Box A…" /></Field>
        {!isPack && (
          <Field label="Part of a bulk lot?" htmlFor="item-lot" hint="Cards in a lot share the lot's price automatically.">
            <select id="item-lot" className="input" value={f.lot_id ?? ''} onChange={(e) => set({ lot_id: e.target.value ? Number(e.target.value) : null })}>
              <option value="">No lot</option>
              {(lots.data || []).map((l) => <option key={l.id} value={l.id}>{l.name} ({money(l.total_cost_cents)})</option>)}
            </select>
          </Field>
        )}
        <Field label="Notes" htmlFor="item-notes"><textarea id="item-notes" className="input" value={f.notes} onChange={(e) => set({ notes: e.target.value })} /></Field>
        {linked && <PriceCompare card={linked} />}
      </More>
      {edit && (edit.sold_qty ?? 0) > 0 && <p className="muted mb-3 text-sm">You've sold {edit.sold_qty} of these so far.</p>}
      {error && <p role="alert" className="mb-2 rounded-2xl bg-rose-50 p-3 font-semibold text-rose-700 dark:bg-rose-950 dark:text-rose-300">{error}</p>}
    </Sheet>
  );
}
