import { useMemo, useState } from 'react';
import { Search, Upload } from 'lucide-react';
import { useData } from '../lib/api';
import { useApp } from '../lib/app';
import { money } from '../lib/format';
import { KINDS, type Item } from '../lib/types';
import { Empty, ErrorBox, Loading, PageHeader } from '../components/ui';
import { ImportDialog } from '../components/ImportDialog';

type Filter = 'instock' | 'soldout' | 'all';

export default function Inventory() {
  const { open } = useApp();
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<Filter>('instock');
  const [sort, setSort] = useState<'new' | 'name' | 'price'>('new');
  const [importing, setImporting] = useState(false);
  const { data, error, reload } = useData<Item[]>('/api/items?status=all');

  const list = useMemo(() => {
    const s = q.trim().toLowerCase();
    let l = (data || []).filter((i) => (filter === 'all' ? true : filter === 'instock' ? i.qty > 0 : i.qty === 0));
    if (s) l = l.filter((i) => `${i.name} ${i.set_name} ${i.card_number} ${i.location} ${i.condition} ${i.notes}`.toLowerCase().includes(s));
    if (sort === 'name') l = [...l].sort((a, b) => a.name.localeCompare(b.name));
    if (sort === 'price') l = [...l].sort((a, b) => b.price_cents - a.price_cents);
    return l;
  }, [data, q, filter, sort]);

  const inStock = (data || []).filter((i) => i.qty > 0);
  const units = inStock.reduce((a, i) => a + i.qty, 0);
  const value = inStock.reduce((a, i) => a + i.qty * i.price_cents, 0);
  const cost = inStock.reduce((a, i) => a + i.qty * i.cost_cents, 0);

  return (
    <div>
      <PageHeader title="My cards" subtitle={data ? `${units} on the shelf · worth ~${money(value, { whole: true })} · cost ${money(cost, { whole: true })}` : ' '}
        right={<button className="btn-primary hidden sm:inline-flex" onClick={() => open.item()}>+ Add card</button>} />

      <div className="relative mb-3">
        <Search className="pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-slate-400" />
        <input className="input bg-white pl-11 dark:bg-slate-900" placeholder="Search name, set, box…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search cards" />
      </div>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        {([['instock', 'On shelf'], ['soldout', 'Sold out'], ['all', 'All']] as const).map(([k, l]) => (
          <button key={k} aria-pressed={filter === k} className={`chip ${filter === k ? 'chip-on' : 'chip-off'}`} onClick={() => setFilter(k)}>{l}</button>
        ))}
        <select aria-label="Sort" className="chip chip-off ml-auto pr-2" value={sort} onChange={(e) => setSort(e.target.value as any)}>
          <option value="new">Newest</option><option value="name">A → Z</option><option value="price">Highest price</option>
        </select>
      </div>

      {error && <ErrorBox text={error} onRetry={reload} />}
      {!data && !error && <Loading />}
      {data && list.length === 0 && (
        data.length === 0
          ? <Empty emoji="🃏" title="No cards yet" text="Add the cards you want to sell. You can add them one at a time or import a spreadsheet."
              action={<div className="flex flex-col gap-2"><button className="btn-primary" onClick={() => open.item()}>Add my first card</button><button className="btn-soft" onClick={() => setImporting(true)}><Upload className="h-5 w-5" /> Import a spreadsheet</button></div>} />
          : <Empty emoji="🔍" title="Nothing matches" text="Try a different search or filter." />
      )}

      {list.length > 0 && (
        <ul className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
          {list.map((i) => <ItemRow key={i.id} item={i} onOpen={() => open.item(i)} onSell={() => open.sale({ preset: { item: i } })} />)}
        </ul>
      )}

      {data && data.length > 0 && (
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
  return (
    <li className={`card flex items-center gap-3 p-3 ${out ? 'opacity-60' : ''}`}>
      <button onClick={onOpen} className="flex min-w-0 flex-1 items-center gap-3 text-left" aria-label={`Edit ${item.name}`}>
        {item.image_url
          ? <img src={item.image_url} alt="" loading="lazy" className="h-16 w-12 shrink-0 rounded-lg bg-slate-100 object-cover" onError={(e) => { (e.target as HTMLImageElement).style.display = 'none'; }} />
          : <span className="flex h-16 w-12 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-brand-100 to-zap-300/60 text-2xl dark:from-brand-900 dark:to-brand-800" aria-hidden>{kind?.emoji ?? '🃏'}</span>}
        <span className="min-w-0 flex-1">
          <span className="block truncate text-base font-bold">{item.name}</span>
          <span className="muted block truncate text-xs">{[item.set_name, item.card_number, item.condition, item.location && `📍${item.location}`].filter(Boolean).join(' · ')}</span>
          <span className="mt-1 flex items-center gap-2 text-sm">
            <span className={`rounded-full px-2 py-0.5 text-xs font-bold ${out ? 'bg-slate-200 text-slate-600 dark:bg-slate-800 dark:text-slate-400' : 'bg-brand-100 text-brand-800 dark:bg-brand-900 dark:text-brand-200'}`}>{out ? 'Sold out' : `×${item.qty}`}</span>
            {item.price_cents > 0 && <span className="font-bold">{money(item.price_cents)}</span>}
            {item.cost_cents === 0 && !out && <span className="text-xs font-semibold text-amber-600 dark:text-amber-400">no cost</span>}
          </span>
        </span>
      </button>
      {!out && <button className="btn-green h-11 shrink-0 px-4 text-sm" onClick={onSell}>Sell</button>}
    </li>
  );
}
