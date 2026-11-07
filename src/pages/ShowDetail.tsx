import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, Check, Pencil, Plus, Trash2 } from 'lucide-react';
import { api, dataChanged, useData } from '../lib/api';
import { platformName, useApp } from '../lib/app';
import { money, niceDate, todayStr } from '../lib/format';
import type { Sale, Show } from '../lib/types';
import { ErrorBox, Field, Loading, useToast } from '../components/ui';

export default function ShowDetail() {
  const { id } = useParams();
  const { open, settings } = useApp();
  const toast = useToast();
  const show = useData<Show>(`/api/shows/${id}`);
  const sales = useData<Sale[]>(`/api/sales?show_id=${id}`);
  const s = show.data;
  const [newTask, setNewTask] = useState('');
  const [wrap, setWrap] = useState({ viewers: '', followers: '', notes: '' });
  const [wrapping, setWrapping] = useState(false);

  // Fill the recap boxes once per show (not on every reload, so typing isn't wiped).
  const showKey = s?.id;
  useEffect(() => {
    if (s) setWrap({ viewers: s.peak_viewers?.toString() ?? '', followers: s.new_followers?.toString() ?? '', notes: s.notes });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showKey]);

  async function saveShow(patch: Partial<Show>, msg?: string) {
    if (!s) return;
    try {
      await api.put(`/api/shows/${s.id}`, { ...s, ...patch });
      dataChanged();
      if (msg) toast({ tone: 'good', text: msg });
    } catch (e: any) { toast({ tone: 'bad', text: e.message }); }
  }

  if (show.error) return <div><BackLink /><ErrorBox text={show.error} onRetry={show.reload} /></div>;
  if (!s) return <div><BackLink /><Loading /></div>;

  const done = s.checklist.filter((c) => c.done).length;
  const allDone = s.checklist.length > 0 && done === s.checklist.length;
  const toggle = (i: number) => {
    const checklist = s.checklist.map((c, j) => (j === i ? { ...c, done: !c.done } : c));
    const nowAll = checklist.every((c) => c.done);
    saveShow({ checklist }, nowAll && !allDone ? 'All set! Have an awesome show ⚡' : undefined);
  };
  const isPlanned = s.status === 'planned';
  const num = (v: string) => (v.trim() === '' ? null : Math.max(0, parseInt(v.replace(/\D/g, ''), 10) || 0));

  return (
    <div>
      <BackLink />
      <div className="mb-4 flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-3xl font-black tracking-tight">{s.title}</h1>
          <p className="muted">{niceDate(s.date, true)}{s.time ? ` · ${s.time}` : ''} · {platformName(settings, s.platform)} {s.status === 'done' && <span className="ml-1 rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-bold text-emerald-800 dark:bg-emerald-900 dark:text-emerald-200">Done</span>}</p>
        </div>
        <button className="btn-ghost h-11 w-11 shrink-0 rounded-full p-0" aria-label="Edit show" onClick={() => open.show(s)}><Pencil className="h-5 w-5" /></button>
      </div>

      {/* Live selling */}
      <button className="btn-green mb-4 h-20 w-full rounded-3xl text-2xl" onClick={() => open.sale({ preset: { showId: s.id, platform: s.platform, date: s.date > todayStr() ? todayStr() : s.date } })}>
        💰 SOLD something!
      </button>

      <div className="mb-4 grid grid-cols-3 gap-3">
        <div className="card"><div className="muted text-xs font-semibold">Sales</div><div className="text-2xl font-black">{s.sales_count}</div></div>
        <div className="card"><div className="muted text-xs font-semibold">Total</div><div className="text-2xl font-black">{money(s.gross_cents, { whole: s.gross_cents >= 100000 })}</div></div>
        <div className="card"><div className="muted text-xs font-semibold">Profit</div><div className={`text-2xl font-black ${s.profit_cents >= 0 ? 'pos' : 'neg'}`}>{money(s.profit_cents, { whole: Math.abs(s.profit_cents) >= 100000 })}</div></div>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        {/* Checklist */}
        <div className="card">
          <div className="mb-2 flex items-center justify-between">
            <h2 className="font-black">Show checklist</h2>
            <span className="muted text-sm font-bold">{done}/{s.checklist.length}</span>
          </div>
          <ul className="space-y-1">
            {s.checklist.map((c, i) => (
              <li key={i} className="flex items-center gap-1">
                <button className="row flex-1 py-2" onClick={() => toggle(i)} aria-pressed={c.done}>
                  <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-xl ring-2 transition ${c.done ? 'bg-emerald-500 text-white ring-emerald-500' : 'ring-slate-300 dark:ring-slate-600'}`}>
                    {c.done && <Check className="h-5 w-5" strokeWidth={3} />}
                  </span>
                  <span className={`font-semibold ${c.done ? 'muted line-through' : ''}`}>{c.text}</span>
                </button>
                <button className="btn-ghost h-10 w-10 shrink-0 rounded-xl p-0 opacity-50 hover:opacity-100" aria-label={`Remove ${c.text}`} onClick={() => saveShow({ checklist: s.checklist.filter((_, j) => j !== i) })}><Trash2 className="h-4 w-4" /></button>
              </li>
            ))}
          </ul>
          <form className="mt-2 flex gap-2" onSubmit={(e) => { e.preventDefault(); if (!newTask.trim()) return; saveShow({ checklist: [...s.checklist, { text: newTask.trim(), done: false }] }); setNewTask(''); }}>
            <input className="input h-11 flex-1" placeholder="Add a to-do…" value={newTask} onChange={(e) => setNewTask(e.target.value)} aria-label="New checklist item" />
            <button className="btn-soft h-11 w-11 p-0" aria-label="Add to-do"><Plus className="h-5 w-5" /></button>
          </form>
        </div>

        {/* Sales in this show */}
        <div className="card p-2">
          <h2 className="px-2 pb-1 pt-2 font-black">Sold in this show</h2>
          {sales.data && sales.data.length === 0 && <p className="muted p-3 text-sm">Nothing yet. Tap the green button each time something sells. 🎯</p>}
          {sales.data?.map((x) => (
            <button key={x.id} className="row" onClick={async () => { try { open.sale({ edit: await api.get<Sale>(`/api/sales/${x.id}`) }); } catch (e: any) { toast({ tone: 'bad', text: e.message }); } }}>
              <span className="min-w-0 flex-1"><span className="block truncate font-semibold">{x.title}</span><span className="muted block text-xs">{x.buyer || ' '}</span></span>
              <span className="text-right"><span className="block font-bold">{money(x.price_cents + x.shipping_charged_cents)}</span><span className={`block text-xs font-bold ${x.profit_cents >= 0 ? 'pos' : 'neg'}`}>{money(x.profit_cents, { sign: true })}</span></span>
            </button>
          ))}
        </div>
      </div>

      {/* Wrap up */}
      <div className="card mt-4">
        <h2 className="mb-3 font-black">{isPlanned ? 'After the show' : 'Show recap'}</h2>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Most viewers" htmlFor="wrap-v"><input id="wrap-v" className="input" inputMode="numeric" value={wrap.viewers} onChange={(e) => setWrap({ ...wrap, viewers: e.target.value })} placeholder="e.g. 25" /></Field>
          <Field label="New followers" htmlFor="wrap-f"><input id="wrap-f" className="input" inputMode="numeric" value={wrap.followers} onChange={(e) => setWrap({ ...wrap, followers: e.target.value })} placeholder="e.g. 8" /></Field>
        </div>
        <Field label="What went well? What to try next time?" htmlFor="wrap-n"><textarea id="wrap-n" className="input" value={wrap.notes} onChange={(e) => setWrap({ ...wrap, notes: e.target.value })} /></Field>
        <div className="flex flex-wrap gap-2">
          {isPlanned ? (
            <button className="btn-primary" disabled={wrapping} onClick={async () => { setWrapping(true); await saveShow({ status: 'done', peak_viewers: num(wrap.viewers), new_followers: num(wrap.followers), notes: wrap.notes }, `Show's done! ${s.sales_count} sales, ${money(s.profit_cents)} profit 🎉`); setWrapping(false); }}>
              ✅ Show's over: save recap
            </button>
          ) : (
            <>
              <button className="btn-primary" onClick={() => saveShow({ peak_viewers: num(wrap.viewers), new_followers: num(wrap.followers), notes: wrap.notes }, 'Saved ✅')}>Save recap</button>
              <button className="btn-ghost" onClick={() => saveShow({ status: 'planned' }, 'Moved back to upcoming')}>Re-open show</button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

function BackLink() {
  return <Link to="/grow" className="btn-ghost -ml-3 mb-2 h-10 px-3 text-sm"><ArrowLeft className="h-4 w-4" /> Shows</Link>;
}
