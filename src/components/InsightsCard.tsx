import { Link } from 'react-router-dom';
import { useData } from '../lib/api';
import { money, niceDate } from '../lib/format';
import { KINDS, type Insights } from '../lib/types';

export function InsightsCard() {
  const { data } = useData<Insights>('/api/insights');
  if (!data) return null;
  const tips: { emoji: string; title: string; body: React.ReactNode }[] = [];
  if (data.underpriced.length) tips.push({ emoji: '📈', title: `${data.underpriced.length} card${data.underpriced.length === 1 ? ' is' : 's are'} priced below market`, body: (
    <ul className="space-y-0.5">{data.underpriced.slice(0, 5).map((i) => <li key={i.id}>{i.name}: you ask {money(i.price_cents)}, market is <b className="pos">{money(i.market_cents)}</b></li>)}</ul>) });
  if (data.belowCost.length) tips.push({ emoji: '📉', title: `${data.belowCost.length} card${data.belowCost.length === 1 ? '' : 's'} now worth less than you paid`, body: (
    <><ul className="space-y-0.5">{data.belowCost.slice(0, 5).map((i) => <li key={i.id}>{i.name}: paid {money(i.cost_cents)}, worth <b className="neg">{money(i.market_cents)}</b></li>)}</ul><p className="muted mt-1">Hold them, or bundle them into a pack with a hit card.</p></>) });
  if (data.aged.length) tips.push({ emoji: '🐢', title: `${data.aged.length} card${data.aged.length === 1 ? ' has' : 's have'} been on the shelf 60+ days`, body: (
    <><ul className="space-y-0.5">{data.aged.slice(0, 5).map((i) => <li key={i.id}>{i.name} · {i.days} days</li>)}</ul><p className="muted mt-1">Try them as giveaways, $1 starts, or in a <Link className="underline" to="/packs/new">mystery pack</Link>.</p></>) });
  if (data.topBuyers.length) tips.push({ emoji: '⭐', title: 'Your best buyers', body: (
    <><ul className="space-y-0.5">{data.topBuyers.slice(0, 5).map((b) => <li key={b.buyer}>{b.buyer}: {b.orders} orders, {money(b.spent)} (last {niceDate(b.last)})</li>)}</ul><p className="muted mt-1">Shout them out on stream and tag them when you have cards they like.</p></>) });
  if (data.bestKinds.length) tips.push({ emoji: '🏆', title: 'What makes you the most money', body: (
    <ul className="space-y-0.5">{data.bestKinds.map((k) => <li key={k.kind}>{KINDS.find((x) => x.id === k.kind)?.label ?? k.kind}: {money(k.profit)} profit from {k.units} sold</li>)}</ul>) });
  if (data.noCost > 0) tips.push({ emoji: '💡', title: `${data.noCost} card${data.noCost === 1 ? ' has' : 's have'} no cost`, body: <p>Add what you paid (or put them in a <Link className="underline" to="/lots">bulk lot</Link>) so profit is right.</p> });
  return (
    <>
      <h2 className="mb-2 mt-6 text-lg font-black">💰 Money tips</h2>
      <div className="card">
        {data.avgDaysToSell != null && <p className="mb-2 text-sm">Cards take about <b>{data.avgDaysToSell} days</b> to sell after you add them.</p>}
        {tips.length === 0 ? <p className="muted text-sm">Sell a few cards and tips will show up here. 🚀</p> : (
          <div className="space-y-3">
            {tips.map((t) => (
              <details key={t.title} className="rounded-2xl bg-slate-50 p-3 text-sm dark:bg-slate-800/60">
                <summary className="cursor-pointer font-bold"><span aria-hidden>{t.emoji}</span> {t.title}</summary>
                <div className="mt-2">{t.body}</div>
              </details>
            ))}
          </div>
        )}
      </div>
    </>
  );
}
