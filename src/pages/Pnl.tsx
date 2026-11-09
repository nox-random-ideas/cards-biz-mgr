import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, ChevronLeft, ChevronRight, Download } from 'lucide-react';
import { useData } from '../lib/api';
import { money, parseDay } from '../lib/format';
import { EXPENSE_META, type Pnl, type PnlMonth } from '../lib/types';
import { ErrorBox, Loading } from '../components/ui';

const monthLabel = (m: string) => parseDay(`${m}-01`).toLocaleDateString(undefined, { month: 'short' });

type RowDef = { label: string; get: (m: PnlMonth) => number | null; kind?: 'total' | 'big' | 'neg' | 'pct'; hint?: string };

export default function PnlPage() {
  const [year, setYear] = useState(new Date().getFullYear());
  const { data, error, reload } = useData<Pnl>(`/api/pnl?year=${year}`);
  const thisMonth = new Date().toISOString().slice(0, 7);
  const [sel, setSel] = useState<string | 'year'>('year');

  const rows: RowDef[] = data ? [
    { label: 'Sales', get: (m) => m.sales },
    { label: 'Shipping buyers paid', get: (m) => m.shippingIn },
    { label: 'Total revenue', get: (m) => m.gross, kind: 'total' },
    { label: 'Platform fees', get: (m) => -m.fees, kind: 'neg' },
    { label: 'Shipping I paid', get: (m) => -m.shippingOut, kind: 'neg' },
    { label: 'Net sales', get: (m) => m.netSales, kind: 'total' },
    { label: 'Cost of cards sold', get: (m) => -m.cogs, kind: 'neg', hint: 'What the cards you sold cost you' },
    { label: 'Gross profit', get: (m) => m.grossProfit, kind: 'total' },
    { label: 'Gross margin', get: (m) => m.grossMarginPct, kind: 'pct' },
    ...data.categories.map((c): RowDef => ({ label: `${EXPENSE_META[c]?.emoji ?? ''} ${EXPENSE_META[c]?.label ?? c}`, get: (m) => -(m.opex[c] || 0), kind: 'neg' })),
    { label: '🤖 AI tools', get: (m) => -m.ai, kind: 'neg' },
    { label: 'Total expenses', get: (m) => -m.opexTotal, kind: 'total' },
    { label: 'Net profit', get: (m) => m.netProfit, kind: 'big' },
    { label: 'Net margin', get: (m) => m.netMarginPct, kind: 'pct' },
  ] : [];

  const fmt = (v: number | null, kind?: string) => (kind === 'pct' ? (v == null ? '—' : `${v}%`) : v === 0 ? '—' : money(v ?? 0));
  const cur = data ? (sel === 'year' ? data.total : data.months.find((m) => m.month === sel) || data.total) : null;

  return (
    <div>
      <Link to="/money" className="btn-ghost -ml-3 mb-2 h-10 px-3 text-sm"><ArrowLeft className="h-4 w-4" /> Money</Link>
      <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-3xl font-black tracking-tight">Profit & Loss 📊</h1>
          <p className="muted">The grown-up report: what came in, what it cost, what's left.</p>
        </div>
        <div className="flex items-center gap-1">
          <button className="btn-ghost h-11 w-11 p-0" aria-label="Previous year" onClick={() => { setYear(year - 1); setSel('year'); }}><ChevronLeft className="h-5 w-5" /></button>
          <span className="w-16 text-center text-xl font-black">{year}</span>
          <button className="btn-ghost h-11 w-11 p-0" aria-label="Next year" onClick={() => { setYear(year + 1); setSel('year'); }} disabled={year >= new Date().getFullYear()}><ChevronRight className="h-5 w-5" /></button>
          <a className="btn-soft ml-2 h-11 text-sm" href={`/api/pnl.csv?year=${year}`} download><Download className="h-4 w-4" /> CSV</a>
        </div>
      </div>
      {error && <ErrorBox text={error} onRetry={reload} />}
      {!data && !error && <Loading />}
      {data && cur && (
        <>
          {/* Phone-friendly single statement */}
          <div className="-mx-1 mb-3 flex gap-2 overflow-x-auto px-1 pb-1">
            <button aria-pressed={sel === 'year'} className={`chip shrink-0 ${sel === 'year' ? 'chip-on' : 'chip-off'}`} onClick={() => setSel('year')}>Whole year</button>
            {data.months.filter((m) => m.month <= thisMonth).map((m) => (
              <button key={m.month} aria-pressed={sel === m.month} className={`chip shrink-0 ${sel === m.month ? 'chip-on' : 'chip-off'}`} onClick={() => setSel(m.month)}>{monthLabel(m.month)}</button>
            ))}
          </div>
          <div className="card mb-6 max-w-xl">
            {rows.map((r) => {
              const v = r.get(cur);
              return (
                <div key={r.label} className={`flex justify-between py-1.5 ${r.kind === 'total' ? 'border-t border-slate-100 font-bold dark:border-slate-800' : ''} ${r.kind === 'big' ? 'mt-1 border-t-2 border-slate-900 pt-2 text-xl font-black dark:border-white' : ''} ${r.kind === 'pct' ? 'muted text-sm' : ''}`}>
                  <span title={r.hint}>{r.label}</span>
                  <span className={r.kind === 'big' ? ((v ?? 0) >= 0 ? 'pos' : 'neg') : (v ?? 0) < 0 && r.kind !== 'pct' ? 'neg' : ''}>{fmt(v, r.kind)}</span>
                </div>
              );
            })}
            <p className="muted mt-3 text-xs">Cards you bought ({money(cur.inventoryBought)}) aren't an expense here. They count as "cost of cards sold" when they sell. {cur.salesCount} sale{cur.salesCount === 1 ? '' : 's'}.</p>
          </div>

          {/* Full year table */}
          <h2 className="mb-2 text-lg font-black">Month by month</h2>
          <div className="card overflow-x-auto p-0">
            <table className="w-full min-w-[900px] text-right text-sm">
              <thead><tr className="border-b border-slate-100 dark:border-slate-800">
                <th className="sticky left-0 bg-white p-2 text-left dark:bg-slate-900"> </th>
                {data.months.map((m) => <th key={m.month} className={`p-2 ${m.month === thisMonth ? 'text-brand-700 dark:text-brand-300' : ''}`}>{monthLabel(m.month)}</th>)}
                <th className="p-2">Total</th>
              </tr></thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.label} className={`${r.kind === 'total' || r.kind === 'big' ? 'border-t border-slate-200 font-bold dark:border-slate-700' : ''} ${r.kind === 'pct' ? 'muted' : ''}`}>
                    <td className="sticky left-0 whitespace-nowrap bg-white p-2 text-left dark:bg-slate-900">{r.label}</td>
                    {data.months.map((m) => { const v = r.get(m); return <td key={m.month} className={`whitespace-nowrap p-2 ${r.kind === 'big' && (v ?? 0) < 0 ? 'neg' : r.kind === 'big' && (v ?? 0) > 0 ? 'pos' : ''}`}>{fmt(v, r.kind)}</td>; })}
                    <td className={`whitespace-nowrap p-2 font-bold ${r.kind === 'big' ? ((r.get(data.total) ?? 0) >= 0 ? 'pos' : 'neg') : ''}`}>{fmt(r.get(data.total), r.kind)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
