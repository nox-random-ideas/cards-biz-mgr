import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowLeft, Minus, Plus, Search, Trash2 } from 'lucide-react';
import { api, dataChanged, useData } from '../lib/api';
import { useApp } from '../lib/app';
import { calcFees, money, parseMoney } from '../lib/format';
import type { Item } from '../lib/types';
import { Field, MoneyInput, PageHeader, Stepper, useToast } from '../components/ui';
import { CardThumb } from '../components/cards';

export default function PackBuilder() {
  const { settings } = useApp();
  const toast = useToast();
  const nav = useNavigate();
  const items = useData<Item[]>('/api/items?status=instock');
  const [q, setQ] = useState('');
  const [inPack, setInPack] = useState<Map<number, number>>(new Map());
  const [name, setName] = useState('');
  const [price, setPrice] = useState('');
  const [count, setCount] = useState(1);
  const [over, setOver] = useState(false);
  const [saving, setSaving] = useState(false);

  const shelf = useMemo(() => {
    const s = q.trim().toLowerCase();
    return (items.data || []).filter((i) => i.kind !== 'pack' && i.qty > 0 && (!s || `${i.name} ${i.set_name} ${i.location}`.toLowerCase().includes(s)));
  }, [items.data, q]);
  const byId = useMemo(() => new Map((items.data || []).map((i) => [i.id, i])), [items.data]);
  const lines = [...inPack.entries()].map(([id, qty]) => ({ item: byId.get(id)!, qty })).filter((l) => l.item);

  const left = (id: number) => (byId.get(id)?.qty ?? 0) - (inPack.get(id) ?? 0) * count;
  function add(id: number, n = 1) {
    const it = byId.get(id); if (!it) return;
    const cur = inPack.get(id) ?? 0;
    if ((cur + n) * count > it.qty) { toast({ tone: 'info', text: `Only ${it.qty} of ${it.name}${count > 1 ? ` (enough for ${Math.floor(it.qty / count)} per pack)` : ''}` }); return; }
    const next = new Map(inPack); next.set(id, cur + n); setInPack(next);
  }
  function change(id: number, qty: number) {
    const next = new Map(inPack);
    if (qty <= 0) next.delete(id); else next.set(id, qty);
    setInPack(next);
  }

  const cost = lines.reduce((a, l) => a + l.qty * l.item.cost_cents, 0);
  const worth = lines.reduce((a, l) => a + l.qty * (l.item.market_cents ?? l.item.price_cents), 0);
  const priceC = parseMoney(price) ?? 0;
  const plat = settings.platforms.find((p) => p.id === settings.defaultPlatform) || settings.platforms[0];
  const profit = priceC - cost - calcFees(plat, priceC, 0);
  const maxCount = lines.length ? Math.min(...lines.map((l) => Math.floor(l.item.qty / l.qty))) : 99;

  async function create() {
    if (!lines.length) return toast({ tone: 'bad', text: 'Add some cards to the pack first.' });
    if (!name.trim()) return toast({ tone: 'bad', text: 'Give the pack a name.' });
    setSaving(true);
    try {
      await api.post('/api/packs', { name: name.trim(), price_cents: priceC, count, components: lines.map((l) => ({ item_id: l.item.id, qty: l.qty })) });
      dataChanged();
      toast({ tone: 'good', text: `${count > 1 ? `${count} packs` : 'Pack'} made! Ready to sell 🎴` });
      nav('/cards?tab=packs');
    } catch (e: any) { toast({ tone: 'bad', text: e.message }); } finally { setSaving(false); }
  }

  return (
    <div className="pb-8">
      <Link to="/cards?tab=packs" className="btn-ghost -ml-3 mb-2 h-10 px-3 text-sm"><ArrowLeft className="h-4 w-4" /> Packs</Link>
      <PageHeader title="Make a pack 🎴" subtitle="Bundle cards together and sell them as one (mystery packs, lots, bundles)." />
      <div className="grid gap-4 lg:grid-cols-2">
        {/* The pack */}
        <div className="order-1 lg:order-2">
          <div
            onDragOver={(e) => { e.preventDefault(); setOver(true); }}
            onDragLeave={() => setOver(false)}
            onDrop={(e) => { e.preventDefault(); setOver(false); const id = Number(e.dataTransfer.getData('text/plain')); if (id) add(id); }}
            className={`card sticky top-4 transition ${over ? 'ring-4 ring-brand-400' : ''}`}>
            <Field label="Pack name" htmlFor="pack-name"><input id="pack-name" className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="Mystery Fire Pack 🔥" /></Field>
            <div className="mb-2 flex items-center justify-between"><span className="label mb-0">Cards in each pack</span><span className="muted text-sm">{lines.reduce((a, l) => a + l.qty, 0)} cards</span></div>
            {lines.length === 0 ? (
              <div className={`mb-4 rounded-2xl border-2 border-dashed p-6 text-center ${over ? 'border-brand-500 bg-brand-50 dark:bg-brand-950/40' : 'border-slate-300 dark:border-slate-700'}`}>
                <div className="text-3xl" aria-hidden>🎴</div>
                <p className="muted text-sm">Drag cards here, or tap <b>＋</b> on a card below.</p>
              </div>
            ) : (
              <ul className="mb-4 space-y-2">
                {lines.map((l) => (
                  <li key={l.item.id} className="flex items-center gap-2 rounded-2xl bg-brand-50 p-2 dark:bg-brand-950/40">
                    <CardThumb src={l.item.photos?.[0] || l.item.image_url} className="h-12 w-9" />
                    <span className="min-w-0 flex-1"><span className="block truncate text-sm font-bold">{l.item.name}</span><span className="muted text-xs">cost {money(l.item.cost_cents)} each</span></span>
                    <Stepper value={l.qty} min={0} max={Math.floor(l.item.qty / count)} onChange={(n) => change(l.item.id, n)} label={`How many ${l.item.name}`} />
                    <button className="btn-ghost h-9 w-9 p-0" aria-label={`Remove ${l.item.name}`} onClick={() => change(l.item.id, 0)}><Trash2 className="h-4 w-4" /></button>
                  </li>
                ))}
              </ul>
            )}
            <div className="grid grid-cols-2 gap-3">
              <Field label="Sell each pack for" htmlFor="pack-price"><MoneyInput id="pack-price" value={price} onChange={setPrice} /></Field>
              <Field label="How many packs?"><Stepper value={count} min={1} max={Math.max(1, maxCount)} onChange={setCount} label="Number of packs" /></Field>
            </div>
            <div className="mb-3 rounded-2xl bg-emerald-50 p-3 text-sm dark:bg-emerald-950/40">
              <div className="flex justify-between"><span className="muted">Cards cost you (per pack)</span><b>{money(cost)}</b></div>
              <div className="flex justify-between"><span className="muted">Cards are worth (per pack)</span><b>{money(worth)}</b></div>
              {priceC > 0 && <div className="mt-1 flex justify-between border-t border-emerald-200 pt-1 dark:border-emerald-900"><span className="font-bold">Profit per pack after {plat?.name} fees</span><b className={profit >= 0 ? 'pos' : 'neg'}>{money(profit, { sign: true })}</b></div>}
              {priceC > 0 && count > 1 && <div className="flex justify-between"><span className="muted">For all {count} packs</span><b className={profit >= 0 ? 'pos' : 'neg'}>{money(profit * count, { sign: true })}</b></div>}
            </div>
            <button className="btn-green w-full text-lg" onClick={create} disabled={saving}>{saving ? 'Making…' : `Make ${count > 1 ? `${count} packs` : 'pack'}`}</button>
            <p className="muted mt-2 text-xs">The cards come off your shelf and go into the pack. Changed your mind later? Open the pack and tap "Unpack".</p>
          </div>
        </div>

        {/* The shelf */}
        <div className="order-2 lg:order-1">
          <div className="relative mb-3">
            <Search className="pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-slate-400" />
            <input className="input bg-white pl-11 dark:bg-slate-900" placeholder="Search your shelf…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search shelf" />
          </div>
          <ul className="space-y-2">
            {shelf.map((i) => (
              <li key={i.id} draggable onDragStart={(e) => { e.dataTransfer.setData('text/plain', String(i.id)); e.dataTransfer.effectAllowed = 'copy'; }}
                className="card flex cursor-grab items-center gap-3 p-2 active:cursor-grabbing">
                <CardThumb src={i.photos?.[0] || i.image_url} className="h-14 w-10" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-semibold">{i.name}</span>
                  <span className="muted block truncate text-xs">{[i.set_name, i.condition, `${left(i.id)} left`].filter(Boolean).join(' · ')}</span>
                </span>
                <span className="text-right text-xs"><span className="block font-bold">{money(i.market_cents ?? i.price_cents)}</span><span className="muted">cost {money(i.cost_cents)}</span></span>
                <div className="flex gap-1">
                  {(inPack.get(i.id) ?? 0) > 0 && <button className="btn-soft h-10 w-10 p-0" aria-label={`One less ${i.name}`} onClick={() => change(i.id, (inPack.get(i.id) ?? 0) - 1)}><Minus className="h-5 w-5" /></button>}
                  <button className="btn-primary h-10 w-10 p-0" aria-label={`Add ${i.name} to pack`} onClick={() => add(i.id)} disabled={left(i.id) < count}><Plus className="h-5 w-5" /></button>
                </div>
              </li>
            ))}
          </ul>
          {items.data && shelf.length === 0 && <p className="muted p-6 text-center">No cards on the shelf match.</p>}
        </div>
      </div>
    </div>
  );
}
