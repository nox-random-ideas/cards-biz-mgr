import { useState } from 'react';
import { Bar, CartesianGrid, ComposedChart, Legend, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Download } from 'lucide-react';
import { useData } from '../lib/api';
import { platformName, useApp } from '../lib/app';
import { money, niceDate, parseDay, periodRange, type PeriodKey } from '../lib/format';
import { EXPENSE_META, type Expense, type Summary } from '../lib/types';
import { Empty, ErrorBox, Loading, PageHeader, PeriodPicker } from '../components/ui';

export default function Money() {
  const { open, settings } = useApp();
  const [period, setPeriod] = useState<PeriodKey>('month');
  const r = periodRange(period);
  const sum = useData<Summary>(`/api/summary?from=${r.from}&to=${r.to}`);
  const exp = useData<Expense[]>(`/api/expenses?from=${r.from}&to=${r.to}`);
  const s = sum.data;

  return (
    <div>
      <PageHeader title="Money" subtitle="Where it came from, where it went" right={<button className="btn-primary hidden sm:inline-flex" onClick={() => open.expense()}>+ Money spent</button>} />
      <PeriodPicker value={period} onChange={setPeriod} />
      {sum.error && <ErrorBox text={sum.error} onRetry={sum.reload} />}
      {!s && !sum.error && <Loading />}
      {s && (
        <>
          <div className="my-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Big label="Money in" value={s.moneyIn} hint="Sales after fees & shipping" tone="pos" />
            <Big label="Money out" value={-s.moneyOut} hint="Everything you spent" tone="neg" />
            <Big label="Profit" value={s.profit} hint="What you really made" tone={s.profit >= 0 ? 'pos' : 'neg'} highlight />
            <Big label="Cash on hand" value={s.cashBalance} hint="All time, right now" />
          </div>

          {s.chart.length > 0 && (
            <div className="card mb-4">
              <h2 className="mb-3 font-black">Money over time</h2>
              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart data={s.chart.map((c) => ({ ...c, label: labelFor(c.bucket), in: c.moneyIn / 100, out: c.moneyOut / 100, profit: c.profit / 100 }))} margin={{ left: -12, right: 4, top: 4 }}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="currentColor" strokeOpacity={0.1} />
                    <XAxis dataKey="label" tick={{ fontSize: 11, fill: 'currentColor' }} tickLine={false} axisLine={false} minTickGap={8} />
                    <YAxis tick={{ fontSize: 11, fill: 'currentColor' }} tickLine={false} axisLine={false} tickFormatter={(v) => `$${v}`} />
                    <Tooltip formatter={(v: any) => money(Math.round(Number(v) * 100))} contentStyle={{ borderRadius: 16, border: 'none', boxShadow: '0 8px 24px rgba(0,0,0,.15)', color: '#0f172a' }} />
                    <Legend wrapperStyle={{ fontSize: 12 }} />
                    <Bar dataKey="in" name="Money in" fill="#10b981" radius={[6, 6, 0, 0]} maxBarSize={28} />
                    <Bar dataKey="out" name="Money out" fill="#f43f5e" radius={[6, 6, 0, 0]} maxBarSize={28} />
                    <Line dataKey="profit" name="Profit" stroke="#7c3aed" strokeWidth={3} dot={false} type="monotone" />
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
            </div>
          )}

          <div className="grid gap-4 lg:grid-cols-2">
            <div className="card">
              <h2 className="mb-2 font-black">How profit is worked out</h2>
              <Line2 label={`Sales (${s.sales.count})`} v={s.sales.itemTotal} />
              {s.sales.shippingCharged > 0 && <Line2 label="Shipping buyers paid" v={s.sales.shippingCharged} />}
              <Line2 label="Platform fees" v={-s.sales.fees} />
              {s.sales.shippingCost > 0 && <Line2 label="Shipping I paid" v={-s.sales.shippingCost} />}
              <Line2 label="What the sold cards cost" v={-s.cogs} />
              {Object.entries(s.expenses).filter(([k, v]) => k !== 'inventory' && v > 0).map(([k, v]) => (
                <Line2 key={k} label={`${EXPENSE_META[k]?.emoji ?? ''} ${EXPENSE_META[k]?.label ?? k}`} v={-v} />
              ))}
              <div className="mt-2 flex justify-between border-t border-slate-100 pt-2 text-lg font-black dark:border-slate-800">
                <span>Profit</span><span className={s.profit >= 0 ? 'pos' : 'neg'}>{money(s.profit)}</span>
              </div>
              {s.expenses.inventory > 0 && <p className="muted mt-2 text-xs">You also spent {money(s.expenses.inventory)} buying cards. That's not a loss: it's on your shelf and counts when the cards sell.</p>}
            </div>

            <div className="card">
              <h2 className="mb-2 font-black">Your shelf</h2>
              <Line2 label="Cards on shelf" text={`${s.inventory.units}`} />
              <Line2 label="What you paid for them" v={s.inventory.cost} />
              <Line2 label="What they could sell for" v={s.inventory.value} />
              {s.byPlatform.length > 0 && (
                <>
                  <h3 className="mb-1 mt-4 font-bold">Sales by platform</h3>
                  {s.byPlatform.map((p) => <Line2 key={p.platform} label={`${platformName(settings, p.platform)} (${p.count})`} v={p.gross} />)}
                </>
              )}
              {s.sales.count > 0 && <Line2 label="Average sale" v={s.sales.avgSale} />}
            </div>
          </div>
        </>
      )}

      <div className="mb-2 mt-6 flex items-center justify-between">
        <h2 className="text-lg font-black">Money spent</h2>
        <button className="btn-soft h-10 text-sm" onClick={() => open.expense()}>+ Add</button>
      </div>
      {exp.error && <ErrorBox text={exp.error} onRetry={exp.reload} />}
      {exp.data && exp.data.length === 0 && <div className="card"><Empty emoji="💸" title="Nothing spent in this period" text="Add sleeves, shipping, card purchases and more." /></div>}
      {exp.data && exp.data.length > 0 && (
        <div className="card p-1.5">
          {exp.data.map((e) => (
            <button key={e.id} className="row" onClick={() => open.expense(e)}>
              <span className="text-2xl" aria-hidden>{EXPENSE_META[e.category]?.emoji ?? '✨'}</span>
              <span className="min-w-0 flex-1">
                <span className="block truncate font-semibold">{e.vendor || EXPENSE_META[e.category]?.label}</span>
                <span className="muted block truncate text-xs">{niceDate(e.date)} · {EXPENSE_META[e.category]?.label}{e.note ? ` · ${e.note}` : ''}</span>
              </span>
              <span className="neg font-bold">−{money(e.amount_cents)}</span>
            </button>
          ))}
        </div>
      )}

      <div className="card mt-6">
        <h2 className="font-black">For taxes & records 🧾</h2>
        <p className="muted mb-3 text-sm">Download spreadsheets (open in Excel or Google Sheets). Good to share with a parent or accountant.</p>
        <div className="flex flex-wrap gap-2">
          <a className="btn-soft h-11 text-sm" href="/api/export/sales" download><Download className="h-4 w-4" /> Sales</a>
          <a className="btn-soft h-11 text-sm" href="/api/export/expenses" download><Download className="h-4 w-4" /> Money spent</a>
          <a className="btn-soft h-11 text-sm" href="/api/export/inventory" download><Download className="h-4 w-4" /> Cards</a>
        </div>
      </div>
    </div>
  );
}

function labelFor(bucket: string) {
  if (bucket.length === 7) return parseDay(`${bucket}-01`).toLocaleDateString(undefined, { month: 'short', year: '2-digit' });
  return parseDay(bucket).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

function Big({ label, value, hint, tone, highlight }: { label: string; value: number; hint: string; tone?: 'pos' | 'neg'; highlight?: boolean }) {
  return (
    <div className={`card ${highlight ? 'ring-2 ring-brand-500' : ''}`}>
      <div className="muted text-sm font-semibold">{label}</div>
      <div className={`mt-1 text-2xl font-black tracking-tight ${tone === 'pos' ? 'pos' : tone === 'neg' ? 'neg' : value < 0 ? 'neg' : ''}`}>{money(value)}</div>
      <div className="muted mt-0.5 text-xs">{hint}</div>
    </div>
  );
}

function Line2({ label, v, text }: { label: string; v?: number; text?: string }) {
  return (
    <div className="flex justify-between py-1 text-sm">
      <span className="muted">{label}</span>
      <span className={`font-semibold ${v !== undefined && v < 0 ? 'neg' : ''}`}>{text ?? money(v ?? 0)}</span>
    </div>
  );
}
