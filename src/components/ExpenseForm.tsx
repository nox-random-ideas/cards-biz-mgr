import { useEffect, useState } from 'react';
import { api, dataChanged } from '../lib/api';
import { useApp } from '../lib/app';
import { centsToInput, money, parseMoney, todayStr } from '../lib/format';
import { EXPENSE_META, type Expense } from '../lib/types';
import { DeleteButton, Field, MoneyInput, More, Sheet, useToast } from './ui';

export function ExpenseForm({ open, onClose, edit }: { open: boolean; onClose: () => void; edit?: Expense }) {
  const toast = useToast();
  const { open: opener } = useApp();
  const [category, setCategory] = useState('supplies');
  const [amount, setAmount] = useState('');
  const [vendor, setVendor] = useState('');
  const [date, setDate] = useState(todayStr());
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setError(''); setSaving(false);
    setCategory(edit?.category ?? 'supplies');
    setAmount(edit ? centsToInput(edit.amount_cents) : '');
    setVendor(edit?.vendor ?? ''); setDate(edit?.date ?? todayStr()); setNote(edit?.note ?? '');
  }, [open, edit]);

  async function save() {
    setError('');
    const cents = parseMoney(amount);
    if (!cents || cents <= 0) return setError('How much did you spend?');
    setSaving(true);
    try {
      const body = { date, category, amount_cents: cents, vendor, note };
      if (edit) await api.put(`/api/expenses/${edit.id}`, body); else await api.post('/api/expenses', body);
      dataChanged(); onClose();
      toast({ tone: 'good', text: edit ? 'Updated ✅' : `Saved: ${money(cents)} on ${EXPENSE_META[category]?.label.toLowerCase()} ✅` });
    } catch (e: any) { setError(e.message); } finally { setSaving(false); }
  }
  async function remove() {
    if (!edit) return;
    try { await api.del(`/api/expenses/${edit.id}`); dataChanged(); onClose(); toast({ tone: 'info', text: 'Deleted.' }); } catch (e: any) { setError(e.message); }
  }

  const cats = Object.entries(EXPENSE_META).filter(([k]) => k !== 'inventory' || edit?.category === 'inventory');

  return (
    <Sheet open={open} onClose={onClose} title={edit ? 'Edit money spent' : 'I spent money 💸'}
      footer={<div className="flex gap-2 pb-1">{edit && <DeleteButton onDelete={remove} />}<button className="btn-primary flex-1 text-lg" onClick={save} disabled={saving}>{saving ? 'Saving…' : 'Save'}</button></div>}>
      {!edit && (
        <button type="button" className="mb-4 w-full rounded-2xl bg-zap-300/50 p-3 text-left text-sm font-semibold dark:bg-zap-500/20"
          onClick={() => { onClose(); setTimeout(() => opener.buy(), 50); }}>
          🃏 Bought cards? <span className="underline">Use “I bought cards”</span> so they go on your shelf.
        </button>
      )}
      <Field label="What for?">
        <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label="Category">
          {cats.map(([k, m]) => (
            <button key={k} type="button" role="radio" aria-checked={category === k} onClick={() => setCategory(k)}
              className={`flex flex-col items-center rounded-2xl p-3 text-center ring-1 ring-inset transition active:scale-95 ${category === k ? 'bg-brand-600 text-white ring-brand-600' : 'bg-white ring-slate-200 dark:bg-slate-900 dark:ring-slate-700'}`}>
              <span className="text-2xl" aria-hidden>{m.emoji}</span>
              <span className="mt-1 text-sm font-bold leading-tight">{m.label}</span>
            </button>
          ))}
        </div>
        <p className="muted mt-2 text-sm">{EXPENSE_META[category]?.hint}</p>
      </Field>
      <Field label="How much?" htmlFor="exp-amount"><MoneyInput id="exp-amount" big value={amount} onChange={setAmount} autoFocus /></Field>
      <Field label="Where / who?" htmlFor="exp-vendor"><input id="exp-vendor" className="input" value={vendor} onChange={(e) => setVendor(e.target.value)} placeholder="Amazon, USPS…" /></Field>
      <More defaultOpen={Boolean(edit?.note)}>
        <Field label="Date" htmlFor="exp-date"><input id="exp-date" type="date" className="input" value={date} onChange={(e) => setDate(e.target.value || todayStr())} /></Field>
        <Field label="Note" htmlFor="exp-note"><textarea id="exp-note" className="input" value={note} onChange={(e) => setNote(e.target.value)} /></Field>
      </More>
      {error && <p role="alert" className="mb-2 rounded-2xl bg-rose-50 p-3 font-semibold text-rose-700 dark:bg-rose-950 dark:text-rose-300">{error}</p>}
    </Sheet>
  );
}
