import { useMemo, useState } from 'react';
import { Search, Upload } from 'lucide-react';
import { api, useData } from '../lib/api';
import { platformName, useApp } from '../lib/app';
import { money, niceDate, periodRange, type PeriodKey } from '../lib/format';
import type { Sale } from '../lib/types';
import { Empty, ErrorBox, Loading, PageHeader, PeriodPicker, Stat, useToast } from '../components/ui';
import { ImportDialog } from '../components/ImportDialog';

export default function Sales() {
  const { open, settings } = useApp();
  const toast = useToast();
  const [period, setPeriod] = useState<PeriodKey>('month');
  const [q, setQ] = useState('');
  const [importing, setImporting] = useState(false);
  const r = periodRange(period);
  const { data, error, reload } = useData<Sale[]>(`/api/sales?from=${r.from}&to=${r.to}`);

  const list = useMemo(() => {
    const s = q.trim().toLowerCase();
    return (data || []).filter((x) => !s || `${x.title} ${x.buyer} ${x.notes} ${x.show_title ?? ''}`.toLowerCase().includes(s));
  }, [data, q]);

  const groups = useMemo(() => {
    const m = new Map<string, Sale[]>();
    for (const s of list) { if (!m.has(s.date)) m.set(s.date, []); m.get(s.date)!.push(s); }
    return [...m.entries()];
  }, [list]);

  const totals = list.reduce((a, s) => ({ gross: a.gross + s.price_cents + s.shipping_charged_cents, fees: a.fees + s.fees_cents, profit: a.profit + s.profit_cents }), { gross: 0, fees: 0, profit: 0 });

  async function openSale(s: Sale) {
    try { open.sale({ edit: await api.get<Sale>(`/api/sales/${s.id}`) }); } catch (e: any) { toast({ tone: 'bad', text: e.message }); }
  }

  return (
    <div>
      <PageHeader title="Sales" subtitle="Everything you've sold" right={<button className="btn-green hidden sm:inline-flex" onClick={() => open.sale()}>+ Log a sale</button>} />
      <PeriodPicker value={period} onChange={setPeriod} />
      <div className="my-4 grid grid-cols-3 gap-3">
        <Stat label="Sold" value={money(totals.gross, { whole: totals.gross >= 100000 })} sub={`${list.length} sale${list.length === 1 ? '' : 's'}`} />
        <Stat label="Fees" value={money(totals.fees, { whole: totals.fees >= 100000 })} />
        <Stat label="Profit" value={money(totals.profit, { whole: Math.abs(totals.profit) >= 100000 })} tone={totals.profit >= 0 ? 'pos' : 'neg'} />
      </div>
      <div className="relative mb-4">
        <Search className="pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-slate-400" />
        <input className="input bg-white pl-11 dark:bg-slate-900" placeholder="Search sales or buyers…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search sales" />
      </div>

      {error && <ErrorBox text={error} onRetry={reload} />}
      {!data && !error && <Loading />}
      {data && list.length === 0 && (
        <Empty emoji="💰" title={q ? 'No matches' : 'No sales here yet'} text={q ? 'Try another search.' : 'Log a sale, or import your Whatnot sales report.'}
          action={!q && <div className="flex flex-col gap-2"><button className="btn-green" onClick={() => open.sale()}>Log a sale</button><button className="btn-soft" onClick={() => setImporting(true)}><Upload className="h-5 w-5" /> Import from Whatnot</button></div>} />
      )}
      {groups.map(([date, sales]) => (
        <section key={date} className="mb-4">
          <h2 className="muted mb-1 px-1 text-sm font-bold uppercase tracking-wide">{niceDate(date)}</h2>
          <div className="card p-1.5">
            {sales.map((s) => (
              <button key={s.id} className="row" onClick={() => openSale(s)}>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-semibold">{s.title || 'Sale'}</span>
                  <span className="muted block truncate text-xs">{[platformName(settings, s.platform), s.buyer, s.show_title && `📺 ${s.show_title}`].filter(Boolean).join(' · ')}</span>
                </span>
                <span className="text-right">
                  <span className="block font-bold">{money(s.price_cents + s.shipping_charged_cents)}</span>
                  <span className={`block text-xs font-bold ${s.profit_cents >= 0 ? 'pos' : 'neg'}`}>{money(s.profit_cents, { sign: true })}</span>
                </span>
              </button>
            ))}
          </div>
        </section>
      ))}
      {data && data.length > 0 && (
        <div className="mt-6 flex justify-center"><button className="btn-ghost" onClick={() => setImporting(true)}><Upload className="h-5 w-5" /> Import sales (CSV)</button></div>
      )}
      <ImportDialog kind="sales" open={importing} onClose={() => setImporting(false)} />
    </div>
  );
}
