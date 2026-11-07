import { useEffect, useState } from 'react';
import { api, dataChanged } from '../lib/api';
import { useApp } from '../lib/app';
import { centsToInput, money, parseMoney } from '../lib/format';
import { CONDITIONS, KINDS, type Item } from '../lib/types';
import { Chips, DeleteButton, Field, MoneyInput, More, Sheet, Stepper, useToast } from './ui';

export function ItemForm({ open, onClose, edit }: { open: boolean; onClose: () => void; edit?: Item }) {
  const toast = useToast();
  const { open: opener } = useApp();
  const [f, setF] = useState({ name: '', set_name: '', card_number: '', kind: 'single', condition: 'NM', qty: 1, cost: '', price: '', location: '', image_url: '', notes: '' });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const set = (p: Partial<typeof f>) => setF((x) => ({ ...x, ...p }));

  useEffect(() => {
    if (!open) return;
    setError(''); setSaving(false);
    setF(edit ? {
      name: edit.name, set_name: edit.set_name, card_number: edit.card_number, kind: edit.kind, condition: edit.condition, qty: edit.qty,
      cost: centsToInput(edit.cost_cents), price: centsToInput(edit.price_cents), location: edit.location, image_url: edit.image_url, notes: edit.notes,
    } : { name: '', set_name: '', card_number: '', kind: 'single', condition: 'NM', qty: 1, cost: '', price: '', location: '', image_url: '', notes: '' });
  }, [open, edit]);

  const graded = f.kind === 'graded';

  async function save(again = false) {
    setError('');
    if (!f.name.trim()) return setError('Give it a name.');
    const cost = f.cost.trim() ? parseMoney(f.cost) : 0;
    const price = f.price.trim() ? parseMoney(f.price) : 0;
    if (cost === null || price === null) return setError('Prices must be numbers.');
    if (f.image_url && !/^https?:\/\//i.test(f.image_url)) return setError('Picture link must start with http:// or https://');
    setSaving(true);
    try {
      const body = { ...f, name: f.name.trim(), condition: f.condition || 'NM', cost_cents: cost, price_cents: price };
      if (edit) await api.put(`/api/items/${edit.id}`, body); else await api.post('/api/items', body);
      dataChanged();
      toast({ tone: 'good', text: edit ? 'Card updated ✅' : `${f.name.trim()} added 🃏` });
      if (again) {
        set({ name: '', card_number: '', qty: 1, price: '', cost: '', notes: '', image_url: '' });
        document.getElementById('item-name')?.focus();
      } else onClose();
    } catch (e: any) { setError(e.message); } finally { setSaving(false); }
  }
  async function remove() {
    if (!edit) return;
    try { await api.del(`/api/items/${edit.id}`); dataChanged(); onClose(); toast({ tone: 'info', text: 'Card removed from your list.' }); } catch (e: any) { setError(e.message); }
  }

  return (
    <Sheet open={open} onClose={onClose} title={edit ? 'Edit card' : 'Add a card 🃏'}
      footer={
        <div className="flex gap-2 pb-1">
          {edit ? <DeleteButton onDelete={remove} /> : <button className="btn-soft" onClick={() => save(true)} disabled={saving}>Save + add another</button>}
          <button className="btn-primary flex-1 text-lg" onClick={() => save(false)} disabled={saving}>{saving ? 'Saving…' : 'Save'}</button>
        </div>
      }>
      {edit && edit.qty > 0 && (
        <button type="button" className="btn-green mb-4 w-full" onClick={() => { onClose(); setTimeout(() => opener.sale({ preset: { item: edit } }), 50); }}>💰 Sell this card</button>
      )}
      <Field label="Card name" htmlFor="item-name">
        <input id="item-name" className="input" data-autofocus value={f.name} onChange={(e) => set({ name: e.target.value })} placeholder="e.g. Pikachu VMAX" />
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Sell for (each)" htmlFor="item-price"><MoneyInput id="item-price" value={f.price} onChange={(v) => set({ price: v })} /></Field>
        <Field label="I paid (each)" htmlFor="item-cost"><MoneyInput id="item-cost" value={f.cost} onChange={(v) => set({ cost: v })} /></Field>
      </div>
      <Field label="How many?"><Stepper value={f.qty} onChange={(n) => set({ qty: n })} label="Quantity" /></Field>
      <Field label="Type"><Chips label="Type" options={KINDS} value={f.kind} onChange={(v) => set({ kind: v, condition: v === 'graded' ? (f.condition.startsWith('PSA') || f.condition.startsWith('CGC') || f.condition.startsWith('BGS') ? f.condition : 'PSA 10') : CONDITIONS.includes(f.condition) ? f.condition : 'NM' })} /></Field>
      {graded ? (
        <Field label="Grade" htmlFor="item-grade"><input id="item-grade" className="input" value={f.condition} onChange={(e) => set({ condition: e.target.value })} placeholder="PSA 10, CGC 9.5…" /></Field>
      ) : (f.kind === 'single' || f.kind === 'lot') ? (
        <Field label="Condition"><Chips label="Condition" options={CONDITIONS.map((c) => ({ id: c, label: c }))} value={f.condition} onChange={(v) => set({ condition: v })} /></Field>
      ) : null}
      <More defaultOpen={Boolean(edit && (edit.set_name || edit.location || edit.notes))}>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Set" htmlFor="item-set"><input id="item-set" className="input" value={f.set_name} onChange={(e) => set({ set_name: e.target.value })} placeholder="Obsidian Flames" /></Field>
          <Field label="Card #" htmlFor="item-num"><input id="item-num" className="input" value={f.card_number} onChange={(e) => set({ card_number: e.target.value })} placeholder="125/197" /></Field>
        </div>
        <Field label="Where is it stored?" htmlFor="item-loc"><input id="item-loc" className="input" value={f.location} onChange={(e) => set({ location: e.target.value })} placeholder="Binder 2, Box A…" /></Field>
        <Field label="Picture link" htmlFor="item-img" hint="Paste an image address (optional)"><input id="item-img" className="input" value={f.image_url} onChange={(e) => set({ image_url: e.target.value })} placeholder="https://…" /></Field>
        <Field label="Notes" htmlFor="item-notes"><textarea id="item-notes" className="input" value={f.notes} onChange={(e) => set({ notes: e.target.value })} /></Field>
      </More>
      {edit && (edit.sold_qty ?? 0) > 0 && <p className="muted mb-3 text-sm">You've sold {edit.sold_qty} of these so far.</p>}
      {(() => {
        const c = parseMoney(f.cost) ?? 0; const p = parseMoney(f.price) ?? 0;
        return p > 0 && c > 0 ? <p className="muted mb-3 text-sm">If it sells for {money(p)}, that's about <b className={p - c >= 0 ? 'pos' : 'neg'}>{money(p - c, { sign: true })}</b> before fees.</p> : null;
      })()}
      {error && <p role="alert" className="mb-2 rounded-2xl bg-rose-50 p-3 font-semibold text-rose-700 dark:bg-rose-950 dark:text-rose-300">{error}</p>}
    </Sheet>
  );
}
