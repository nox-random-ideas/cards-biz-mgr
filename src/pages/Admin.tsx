import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api, useData } from '../lib/api';
import { useApp } from '../lib/app';
import { money } from '../lib/format';
import type { AdminBilling } from '../lib/types';
import { PageHeader, useToast } from '../components/ui';

const usd = (micro: number) => `$${(micro / 1e6).toFixed(2)}`;

/** Card Shop HQ's own admin page: approve paid credit requests and adjust any shop's credits. */
export default function AdminPage() {
  const { user } = useApp();
  const { data, error, reload } = useData<AdminBilling>(user.platformAdmin ? '/api/admin/billing' : null);
  if (!user.platformAdmin) return <div className="card">This page is only for the Card Shop HQ team. <Link className="underline" to="/">Go home</Link></div>;
  if (error) return <div className="card">{error}</div>;
  if (!data) return <div className="card">Loading…</div>;
  return (
    <div className="max-w-3xl">
      <PageHeader title="🛠️ Credits admin" subtitle="Approve paid requests and adjust any shop's AI credits." />
      <section className="card mb-4 grid grid-cols-3 gap-2 text-center">
        <div><div className="muted text-xs font-semibold">Paid to us</div><div className="text-xl font-black">{money(data.totals.paid_cents)}</div></div>
        <div><div className="muted text-xs font-semibold">AI cost (all time)</div><div className="text-xl font-black">{usd(data.totals.cost_micro)}</div></div>
        <div><div className="muted text-xs font-semibold">Unused credits</div><div className="text-xl font-black">{data.totals.credits_out.toLocaleString()}</div></div>
      </section>

      <section className="card mb-4">
        <h2 className="mb-2 text-lg font-black">Waiting for you ({data.requests.length})</h2>
        {!data.requests.length && <p className="muted text-sm">No credit requests right now.</p>}
        <ul className="space-y-3">
          {data.requests.map((r) => <RequestRow key={r.id} r={r} onDone={reload} />)}
        </ul>
      </section>

      <section className="card mb-4">
        <h2 className="mb-2 text-lg font-black">Shops ({data.shops.length})</h2>
        <ul className="divide-y divide-slate-100 dark:divide-slate-800">
          {data.shops.map((s) => <ShopRow key={s.id} s={s} onDone={reload} />)}
        </ul>
      </section>
    </div>
  );
}

function RequestRow({ r, onDone }: { r: AdminBilling['requests'][number]; onDone: () => void }) {
  const toast = useToast();
  const [sure, setSure] = useState<'' | 'approve' | 'decline'>('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  async function act(kind: 'approve' | 'decline') {
    setBusy(true);
    try {
      await api.post(`/api/admin/requests/${r.id}/${kind}`, { note: note.trim() });
      toast({ tone: 'good', text: kind === 'approve' ? `Added ${r.credits.toLocaleString()} credits to ${r.shop_name} ✅` : 'Request declined.' });
      onDone();
    } catch (e: any) { toast({ tone: 'bad', text: e.message }); setBusy(false); setSure(''); }
  }
  return (
    <li className="rounded-2xl bg-slate-50 p-3 dark:bg-slate-800/60">
      <div className="font-bold">{r.shop_name}: {r.credits.toLocaleString()} credits for {money(r.price_cents)}</div>
      <div className="muted text-xs">{r.requested_by ?? 'unknown'} · {new Date(r.created_at.replace(' ', 'T') + 'Z').toLocaleString()}</div>
      <input className="input mt-2 h-11" placeholder="Note (e.g. paid by Venmo)" value={note} onChange={(e) => setNote(e.target.value)} aria-label="Note" maxLength={200} />
      {sure ? (
        <div className="mt-2 flex gap-2">
          <button className={`btn h-11 flex-1 text-white ${sure === 'approve' ? 'bg-emerald-600' : 'bg-rose-600'}`} disabled={busy} onClick={() => act(sure)}>
            {sure === 'approve' ? `Yes, I got ${money(r.price_cents)}: add credits` : 'Yes, decline'}
          </button>
          <button className="btn-ghost h-11" onClick={() => setSure('')}>Back</button>
        </div>
      ) : (
        <div className="mt-2 flex gap-2">
          <button className="btn-green h-11 flex-1" onClick={() => setSure('approve')}>Payment received</button>
          <button className="btn-ghost h-11" onClick={() => setSure('decline')}>Decline</button>
        </div>
      )}
    </li>
  );
}

function ShopRow({ s, onDone }: { s: AdminBilling['shops'][number]; onDone: () => void }) {
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [n, setN] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const credits = Number(n);
  const valid = Number.isInteger(credits) && credits !== 0 && n.trim() !== '';
  async function save() {
    setBusy(true);
    try {
      await api.post(`/api/admin/shops/${s.id}/credits`, { credits, note: note.trim() || undefined });
      toast({ tone: 'good', text: `${credits > 0 ? 'Added' : 'Removed'} ${Math.abs(credits).toLocaleString()} credits ${credits > 0 ? 'to' : 'from'} ${s.name}` });
      setN(''); setNote(''); setOpen(false); onDone();
    } catch (e: any) { toast({ tone: 'bad', text: e.message }); } finally { setBusy(false); }
  }
  return (
    <li className="py-3">
      <button className="flex min-h-[44px] w-full items-center gap-2 text-left" onClick={() => setOpen(!open)} aria-expanded={open}>
        <span className="min-w-0 flex-1"><b className="block truncate">{s.name}</b><span className="muted block text-xs">{s.owner_email ?? 'no owner'} · used {s.used_30d} in 30 days · cost {usd(s.cost_micro_30d)} · paid {money(s.paid_cents)}</span></span>
        <span className="text-lg font-black">{s.credits.toLocaleString()}</span>
      </button>
      {open && (
        <div className="anim-pop mt-2 grid gap-2 sm:grid-cols-[8rem_1fr_auto]">
          <input className="input h-11" inputMode="numeric" placeholder="+100 or -50" value={n} onChange={(e) => setN(e.target.value)} aria-label="Credits to add or remove" />
          <input className="input h-11" placeholder="Why (shown to the shop)" value={note} onChange={(e) => setNote(e.target.value)} aria-label="Reason" maxLength={200} />
          <button className="btn-primary h-11" disabled={!valid || busy} onClick={save}>{valid && credits < 0 ? 'Remove' : 'Add free credits'}</button>
        </div>
      )}
    </li>
  );
}
