import { Link, useNavigate } from 'react-router-dom';
import { Settings as Cog, ChevronRight, UserCircle } from 'lucide-react';
import { useData } from '../lib/api';
import { useApp } from '../lib/app';
import { daysUntil, money, monthName, niceDate, periodRange, todayStr } from '../lib/format';
import type { Summary } from '../lib/types';
import { ErrorBox, Loading } from '../components/ui';
import { QUICK_ACTIONS } from '../lib/quick';

function greeting() {
  const h = new Date().getHours();
  return h < 12 ? 'Good morning' : h < 18 ? 'Hey' : 'Good evening';
}

export default function Home() {
  const { settings, user, open, role } = useApp();
  const nav = useNavigate();
  const r = periodRange('month');
  const { data, error, reload } = useData<Summary>(`/api/summary?from=${r.from}&to=${r.to}&today=${todayStr()}`);
  const name = settings.ownerName || user.name.split(' ')[0] || '';
  const goal = settings.monthlyProfitGoalCents;

  return (
    <div>
      <div className="mb-5 flex items-start justify-between gap-3">
        <div>
          <p className="muted font-semibold">{settings.businessName}</p>
          <h1 className="text-3xl font-black tracking-tight">{greeting()}{name ? `, ${name}` : ''}! 👋</h1>
        </div>
        <div className="flex md:hidden">
          <Link to="/account" className="btn-ghost h-12 w-12 rounded-full p-0" aria-label="My account">
            {user.picture ? <img src={user.picture} alt="" className="h-8 w-8 rounded-full" referrerPolicy="no-referrer" /> : <UserCircle className="h-7 w-7" />}
          </Link>
          <Link to="/settings" className="btn-ghost h-12 w-12 rounded-full p-0" aria-label="Settings"><Cog className="h-6 w-6" /></Link>
        </div>
      </div>

      {/* Goal */}
      {data && goal > 0 && <GoalBar profit={data.profit} goal={goal} />}

      {/* Big actions */}
      {role !== 'viewer' && <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
        {QUICK_ACTIONS.map((a) => (
          <button key={a.k} onClick={() => (a.k === 'sale' ? open.sale() : a.k === 'buy' ? open.buy() : a.k === 'expense' ? open.expense() : nav('/scan'))}
            className={`flex min-h-[7rem] flex-col items-start justify-between rounded-3xl p-4 text-left shadow-md transition active:scale-95 ${a.cls}`}>
            <span className="text-3xl" aria-hidden>{a.emoji}</span>
            <span className="text-lg font-black leading-tight">{a.title}</span>
          </button>
        ))}
      </div>}

      {error && <ErrorBox text={error} onRetry={reload} />}
      {!data && !error && <Loading />}
      {data && (
        <>
          <NextShow s={data.nextShow} onPlan={() => open.show()} />

          <h2 className="mb-2 mt-6 text-lg font-black">{monthName()} so far</h2>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Link to="/money" className="card transition active:scale-[.98]"><div className="muted text-sm font-semibold">Profit</div><div className={`text-2xl font-black ${data.profit >= 0 ? 'pos' : 'neg'}`}>{money(data.profit)}</div></Link>
            <Link to="/sales" className="card transition active:scale-[.98]"><div className="muted text-sm font-semibold">Sales</div><div className="text-2xl font-black">{data.sales.count}</div><div className="muted text-xs">{money(data.sales.gross)} total</div></Link>
            <Link to="/money" className="card transition active:scale-[.98]"><div className="muted text-sm font-semibold">Cash on hand</div><div className={`text-2xl font-black ${data.cashBalance < 0 ? 'neg' : ''}`}>{money(data.cashBalance)}</div></Link>
            <Link to="/cards" className="card transition active:scale-[.98]"><div className="muted text-sm font-semibold">Cards on shelf</div><div className="text-2xl font-black">{data.inventory.units}</div><div className="muted text-xs">worth ~{money(data.inventory.value, { whole: true })}</div></Link>
          </div>

          {data.tips.itemsWithoutCost > 0 && (
            <Link to="/cards" className="card mt-3 flex items-center gap-3 bg-zap-300/40 ring-zap-400/40 dark:bg-zap-500/10">
              <span className="text-2xl" aria-hidden>💡</span>
              <span className="flex-1 text-sm font-semibold">{data.tips.itemsWithoutCost} card{data.tips.itemsWithoutCost === 1 ? ' has' : 's have'} no “I paid” price. Add it so your profit is right.</span>
              <ChevronRight className="h-5 w-5" />
            </Link>
          )}

          <h2 className="mb-2 mt-6 text-lg font-black">Latest</h2>
          <div className="card p-2">
            {data.recent.length === 0 ? (
              <p className="muted p-4 text-center">Nothing yet. Tap a big button above to start! 🚀</p>
            ) : data.recent.map((a) => (
              <Link key={`${a.type}-${a.id}`} to={a.type === 'sale' ? '/sales' : a.type === 'expense' ? '/money' : '/cards'} className="row">
                <span className="text-2xl" aria-hidden>{a.type === 'sale' ? '💰' : a.type === 'expense' ? '💸' : '🃏'}</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-semibold">{a.label || (a.type === 'sale' ? 'Sale' : 'Expense')}</span>
                  <span className="muted block text-xs">{a.type === 'item' ? 'Added to cards' : niceDate(a.date)}</span>
                </span>
                <span className={`font-bold ${a.type === 'sale' ? 'pos' : a.type === 'expense' ? 'neg' : 'muted'}`}>
                  {a.type === 'item' ? `×${a.amount_cents}` : money(a.amount_cents, { sign: true })}
                </span>
              </Link>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

function GoalBar({ profit, goal }: { profit: number; goal: number }) {
  const pct = Math.max(0, Math.min(100, Math.round((profit / goal) * 100)));
  const done = profit >= goal;
  return (
    <div className="card mb-5 bg-gradient-to-br from-brand-600 to-brand-800 text-white ring-0">
      <div className="flex items-baseline justify-between">
        <span className="font-bold">🎯 {monthName()} profit goal</span>
        <span className="text-sm font-semibold opacity-90">{money(goal, { whole: true })}</span>
      </div>
      <div className="mt-3 h-5 overflow-hidden rounded-full bg-white/20" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label="Goal progress">
        <div className="h-full rounded-full bg-zap-400 transition-all duration-700" style={{ width: `${Math.max(pct, profit > 0 ? 4 : 0)}%` }} />
      </div>
      <div className="mt-2 text-sm font-semibold">
        {done ? `🏆 Goal smashed! ${money(profit)} profit this month!` : profit <= 0 ? `Let's go! First sale gets the bar moving.` : `${money(profit)} done · ${money(goal - profit)} to go · ${pct}%`}
      </div>
    </div>
  );
}

function NextShow({ s, onPlan }: { s: Summary['nextShow']; onPlan: () => void }) {
  if (!s) {
    return (
      <button onClick={onPlan} className="card flex w-full items-center gap-3 text-left transition active:scale-[.98]">
        <span className="text-3xl" aria-hidden>📅</span>
        <span className="flex-1"><span className="block font-black">No show planned</span><span className="muted block text-sm">Plan your next Whatnot stream</span></span>
        <ChevronRight className="h-5 w-5" />
      </button>
    );
  }
  const done = s.checklist.filter((c) => c.done).length;
  const d = daysUntil(s.date);
  return (
    <Link to={`/shows/${s.id}`} className="card flex items-center gap-3 transition active:scale-[.98]">
      <span className="flex h-14 w-14 shrink-0 flex-col items-center justify-center rounded-2xl bg-zap-400 text-slate-900">
        <span className="text-[10px] font-bold uppercase">{d === 0 ? 'Today' : d === 1 ? 'Tmrw' : 'In'}</span>
        <span className="text-lg font-black leading-none">{d <= 1 ? '⚡' : `${d}d`}</span>
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate font-black">{s.title}</span>
        <span className="muted block text-sm">{niceDate(s.date)}{s.time ? ` · ${s.time}` : ''} · checklist {done}/{s.checklist.length}</span>
      </span>
      <ChevronRight className="h-5 w-5" />
    </Link>
  );
}
