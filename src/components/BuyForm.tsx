import { useEffect, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { api, dataChanged } from '../lib/api';
import { money, parseMoney, todayStr } from '../lib/format';
import { CONDITIONS, KINDS } from '../lib/types';
import { Field, MoneyInput, More, Sheet, Stepper, useToast } from './ui';

type Row = { key: string; name: string; qty: number; kind: string; condition: string; sell: string };
const blank = (): Row => ({ key: Math.random().toString(36).slice(2), name: '', qty: 1, kind: 'single', condition: 'NM', sell: '' });

export function BuyForm({ open, onClose }: { open: boolean; onClose: () => void }) {
  const toast = useToast();
  const [total, setTotal] = useState('');
  const [vendor, setVendor] = useState('');
  const [date, setDate] = useState(todayStr());
  const [note, setNote] = useState('');
  const [rows, setRows] = useState<Row[]>([blank()]);
  const [addToInventory, setAddToInventory] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setTotal(''); setVendor(''); setDate(todayStr()); setNote(''); setRows([blank()]); setAddToInventory(true); setError(''); setSaving(false);
  }, [open]);

  const totalCents = parseMoney(total);
  const filled = rows.filter((r) => r.name.trim());
  const units = filled.reduce((a, r) => a + r.qty, 0);
  const each = totalCents && units ? Math.round(totalCents / units) : 0;
  const update = (key: string, p: Partial<Row>) => setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...p } : r)));

  async function save() {
    setError('');
    if (!totalCents || totalCents <= 0) return setError('How much did you pay in total?');
    if (addToInventory && filled.length === 0) return setError('Type at least one card name, or switch off "Add to my cards".');
    for (const r of filled) {
      if (r.sell && parseMoney(r.sell) === null) return setError(`"Sell for" price for ${r.name} isn't a number.`);
    }
    setSaving(true);
    try {
      await api.post('/api/expenses', {
        date, category: 'inventory', amount_cents: totalCents, vendor, note,
        items: addToInventory ? filled.map((r) => ({
          name: r.name.trim(), qty: r.qty, kind: r.kind, condition: r.condition, cost_cents: each, price_cents: parseMoney(r.sell) ?? 0,
        })) : undefined,
      });
      dataChanged(); onClose();
      toast({ tone: 'good', text: addToInventory ? `Added ${units} card${units === 1 ? '' : 's'} to your shelf 🃏` : 'Purchase saved ✅' });
    } catch (e: any) { setError(e.message); } finally { setSaving(false); }
  }

  return (
    <Sheet open={open} onClose={onClose} title="I bought cards 🛍️"
      footer={<button className="btn-primary mb-1 w-full text-lg" onClick={save} disabled={saving}>{saving ? 'Saving…' : 'Save purchase'}</button>}>
      <Field label="How much did you pay (total)?" htmlFor="buy-total">
        <MoneyInput id="buy-total" big value={total} onChange={setTotal} autoFocus />
      </Field>
      <Field label="Where from?" htmlFor="buy-vendor">
        <input id="buy-vendor" className="input" value={vendor} onChange={(e) => setVendor(e.target.value)} placeholder="Card show, Target, a friend…" />
      </Field>

      <label className="mb-3 flex cursor-pointer items-center gap-3 rounded-2xl bg-slate-100 p-3 dark:bg-slate-800">
        <input type="checkbox" className="h-6 w-6 accent-brand-600" checked={addToInventory} onChange={(e) => setAddToInventory(e.target.checked)} />
        <span className="font-semibold">Add to my cards (inventory)</span>
      </label>

      {addToInventory && (
        <div className="mb-4">
          <div className="label">What did you get?</div>
          <div className="space-y-3">
            {rows.map((r, i) => (
              <div key={r.key} className="rounded-2xl bg-brand-50 p-3 dark:bg-brand-950/40">
                <div className="flex items-center gap-2">
                  <input aria-label={`Card ${i + 1} name`} className="input h-11 flex-1 bg-white dark:bg-slate-900" placeholder={i === 0 ? 'e.g. Charizard ex, or "Bulk lot"' : 'Card name'}
                    value={r.name} onChange={(e) => update(r.key, { name: e.target.value })} />
                  {rows.length > 1 && (
                    <button type="button" className="btn-ghost h-11 w-11 rounded-xl p-0" aria-label="Remove" onClick={() => setRows((rs) => rs.filter((x) => x.key !== r.key))}><Trash2 className="h-5 w-5" /></button>
                  )}
                </div>
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <Stepper value={r.qty} min={1} onChange={(n) => update(r.key, { qty: n })} label="How many" />
                  <select aria-label="Type" className="h-11 rounded-xl bg-white px-2 text-sm font-semibold ring-1 ring-slate-200 dark:bg-slate-900 dark:ring-slate-700" value={r.kind} onChange={(e) => update(r.key, { kind: e.target.value })}>
                    {KINDS.filter((k) => k.id !== 'pack').map((k) => <option key={k.id} value={k.id}>{k.emoji} {k.label}</option>)}
                  </select>
                  <select aria-label="Condition" className="h-11 rounded-xl bg-white px-2 text-sm font-semibold ring-1 ring-slate-200 dark:bg-slate-900 dark:ring-slate-700" value={r.condition} onChange={(e) => update(r.key, { condition: e.target.value })}>
                    {CONDITIONS.map((c) => <option key={c}>{c}</option>)}
                  </select>
                  <div className="w-32"><MoneyInput ariaLabel="Sell for (each)" placeholder="Sell for" value={r.sell} onChange={(v) => update(r.key, { sell: v })} /></div>
                </div>
              </div>
            ))}
          </div>
          <button type="button" className="btn-soft mt-3 h-11" onClick={() => setRows((rs) => [...rs, blank()])}><Plus className="h-5 w-5" /> Another card</button>
          {units > 0 && totalCents ? (
            <p className="muted mt-3 text-sm">That's about <b className="text-slate-900 dark:text-white">{money(each)}</b> per card ({units} card{units === 1 ? '' : 's'}). We'll use this as the cost so your profit is right.</p>
          ) : null}
        </div>
      )}

      <More>
        <Field label="Date" htmlFor="buy-date"><input id="buy-date" type="date" className="input" value={date} onChange={(e) => setDate(e.target.value || todayStr())} /></Field>
        <Field label="Note" htmlFor="buy-note"><textarea id="buy-note" className="input" value={note} onChange={(e) => setNote(e.target.value)} /></Field>
      </More>
      {error && <p role="alert" className="mb-2 rounded-2xl bg-rose-50 p-3 font-semibold text-rose-700 dark:bg-rose-950 dark:text-rose-300">{error}</p>}
    </Sheet>
  );
}
