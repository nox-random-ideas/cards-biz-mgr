import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Camera, RefreshCw, Search, Upload } from 'lucide-react';
import { api, dataChanged, useData } from '../lib/api';
import { useApp } from '../lib/app';
import { money } from '../lib/format';
import { KINDS, type Item } from '../lib/types';
import { Empty, ErrorBox, Loading, PageHeader, useToast } from '../components/ui';
import { ImportDialog } from '../components/ImportDialog';
import { CardThumb } from '../components/cards';

type Filter = 'instock' | 'soldout' | 'all';

export default function Inventory() {
  const { open } = useApp();
  const toast = useToast();
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') === 'packs' ? 'packs' : 'cards';
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<Filter>('instock');
  const [sort, setSort] = useState<'new' | 'name' | 'price'>('new');
  const [importing, setImporting] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const { data, error, reload } = useData<Item[]>('/api/items?status=all');

  const list = useMemo(() => {
    const s = q.trim().toLowerCase();
    let l = (data || []).filter((i) => (tab === 'packs' ? i.kind === 'pack' : i.kind !== 'pack'));
    l = l.filter((i) => (filter === 'all' ? true : filter === 'instock' ? i.qty > 0 : i.qty === 0));
    if (s) l = l.filter((i) => `${i.name} ${i.set_name} ${i.card_number} ${i.location} ${i.condition} ${i.notes}`.toLowerCase().includes(s));
    if (sort === 'name') l = [...l].sort((a, b) => a.name.localeCompare(b.name));
    if (sort === 'price') l = [...l].sort((a, b) => (b.market_cents ?? b.price_cents) - (a.market_cents ?? a.price_cents));
    return l;
  }, [data, q, filter, sort, tab]);

  const inStock = (data || []).filter((i) => i.qty > 0);
  const units = inStock.reduce((a, i) => a + i.qty, 0);
  const value = inStock.reduce((a, i) => a + i.qty * (i.market_cents ?? i.price_cents), 0);
  const cost = inStock.reduce((a, i) => a + i.qty * i.cost_cents, 0);
  const linked = inStock.filter((i) => i.catalog_id).length;

  async function refresh() {
    setRefreshing(true);
    try {
      const r = await api.post<{ checked: number; updated: number; changes: { name: string; from: number; to: number }[] }>('/api/items/refresh-prices');
      dataChanged();
      const up = r.changes.filter((c) => c.to > c.from).length;
      toast({ tone: 'good', text: r.updated ? `Updated ${r.updated} market price${r.updated === 1 ? '' : 's'}${up ? ` · ${up} went up 📈` : ''}` : 'Prices are up to date ✅' });
    } catch (e: any) { toast({ tone: 'bad', text: e.message }); } finally { setRefreshing(false); }
  }

  return (
    <div>
      <PageHeader title="My cards" subtitle={data ? `${units} on the shelf · worth ~${money(value, { whole: true })} · cost ${money(cost, { whole: true })}` : ' '}
        right={<button className="btn-primary hidden sm:inline-flex" onClick={() => open.item()}>+ Add card</button>} />

      <div className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Link to="/scan" className="btn bg-gradient-to-r from-brand-600 to-fuchsia-500 text-white shadow-md"><Camera className="h-5 w-5" /> Scan cards</Link>
        <Link to="/lookup" className="btn-soft"><Search className="h-5 w-5" /> Price check</Link>
        <Link to="/lots" className="btn-soft">📚 Bulk lots</Link>
        <Link to="/packs/new" className="btn-soft">🎴 Make a pack</Link>
      </div>

      <div className="mb-3 flex gap-2" role="tablist">
        {(['cards', 'packs'] as const).map((t) => (
          <button key={t} role="tab" aria-selected={tab === t} className={`chip ${tab === t ? 'chip-on' : 'chip-off'}`} onClick={() => setParams(t === 'packs' ? { tab: 'packs' } : {})}>
            {t === 'cards' ? '🃏 Cards' : `🎴 Packs${data ? ` (${data.filter((i) => i.kind === 'pack' && i.qty > 0).length})` : ''}`}
          </button>
        ))}
        {linked > 0 && tab === 'cards' && (
          <button className="chip chip-off ml-auto" onClick={refresh} disabled={refreshing}><RefreshCw className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`} /> {refreshing ? 'Checking…' : 'Update prices'}</button>
        )}
      </div>

      <div className="relative mb-3">
        <Search className="pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-slate-400" />
        <input className="input bg-white pl-11 dark:bg-slate-900" placeholder="Search name, set, box…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search cards" />
      </div>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        {([['instock', 'On shelf'], ['soldout', 'Sold out'], ['all', 'All']] as const).map(([k, l]) => (
          <button key={k} aria-pressed={filter === k} className={`chip ${filter === k ? 'chip-on' : 'chip-off'}`} onClick={() => setFilter(k)}>{l}</button>
        ))}
        <select aria-label="Sort" className="chip chip-off ml-auto pr-2" value={sort} onChange={(e) => setSort(e.target.value as any)}>
          <option value="new">Newest</option><option value="name">A → Z</option><option value="price">Most valuable</option>
        </select>
      </div>

      {error && <ErrorBox text={error} onRetry={reload} />}
      {!data && !error && <Loading />}
      {data && list.length === 0 && (
        tab === 'packs'
          ? <Empty emoji="🎴" title="No packs yet" text="Bundle cards into mystery packs or lots and sell them as one." action={<Link className="btn-primary" to="/packs/new">Make a pack</Link>} />
          : data.length === 0
            ? <Empty emoji="🃏" title="No cards yet" text="Snap a photo and AI adds the card for you, or add one by hand."
                action={<div className="flex flex-col gap-2"><Link className="btn-primary" to="/scan"><Camera className="h-5 w-5" /> Scan my cards</Link><button className="btn-soft" onClick={() => open.item()}>Add a card by hand</button><button className="btn-ghost" onClick={() => setImporting(true)}><Upload className="h-5 w-5" /> Import a spreadsheet</button></div>} />
            : <Empty emoji="🔍" title="Nothing matches" text="Try a different search or filter." />
      )}

      {list.length > 0 && (
        <ul className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
          {list.map((i) => <ItemRow key={i.id} item={i} onOpen={() => open.item(i)} onSell={() => open.sale({ preset: { item: i } })} />)}
        </ul>
      )}

      {data && data.length > 0 && tab === 'cards' && (
        <div className="mt-6 flex justify-center">
          <button className="btn-ghost" onClick={() => setImporting(true)}><Upload className="h-5 w-5" /> Import cards from a spreadsheet</button>
        </div>
      )}
      <ImportDialog kind="items" open={importing} onClose={() => setImporting(false)} />
    </div>
  );
}

function ItemRow({ item, onOpen, onSell }: { item: Item; onOpen: () => void; onSell: () => void }) {
  const kind = KINDS.find((k) => k.id === item.kind);
  const out = item.qty === 0;
  const under = item.market_cents != null && item.price_cents > 0 && item.market_cents >= item.price_cents * 1.2;
  return (
    <li className={`card flex items-center gap-3 p-3 ${out ? 'opacity-60' : ''}`}>
      <button onClick={onOpen} className="flex min-w-0 flex-1 items-center gap-3 text-left" aria-label={`Edit ${item.name}`}>
        <CardThumb src={item.photos?.[0] || item.image_url} emoji={kind?.emoji ?? '🃏'} />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-base font-bold">{item.name}</span>
          <span className="muted block truncate text-xs">{[item.set_name, item.card_number, item.condition, item.location && `📍${item.location}`].filter(Boolean).join(' · ')}</span>
          <span className="mt-1 flex flex-wrap items-center gap-x-2 text-sm">
            <span className={`rounded-full px-2 py-0.5 text-xs font-bold ${out ? 'bg-slate-200 text-slate-600 dark:bg-slate-800 dark:text-slate-400' : 'bg-brand-100 text-brand-800 dark:bg-brand-900 dark:text-brand-200'}`}>{out ? 'Sold out' : `×${item.qty}`}</span>
            {item.price_cents > 0 && <span className="font-bold">{money(item.price_cents)}</span>}
            {item.market_cents != null && <span className="text-xs text-emerald-600 dark:text-emerald-400">mkt {money(item.market_cents)}</span>}
            {under && !out && <span className="text-xs font-bold text-amber-600">↑ price low?</span>}
            {item.cost_cents === 0 && !out && item.kind !== 'pack' && <span className="text-xs font-semibold text-amber-600 dark:text-amber-400">no cost</span>}
            {item.lot_id && <span className="text-xs">📚</span>}
          </span>
        </span>
      </button>
      {!out && <button className="btn-green h-11 shrink-0 px-4 text-sm" onClick={onSell}>Sell</button>}
    </li>
  );
}
