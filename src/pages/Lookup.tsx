import { useRef, useState } from 'react';
import { Camera, Loader2 } from 'lucide-react';
import { api, useData } from '../lib/api';
import { useApp } from '../lib/app';
import { money, niceDate } from '../lib/format';
import { uploadPhotoWithData } from '../lib/photo';
import { ownReading, useOwnAi } from '../lib/ownAi';
import type { AiStatus, CatalogCard, IdentifyResult } from '../lib/types';
import { PageHeader, useToast } from '../components/ui';
import { CardThumb, CatalogSearch, DealChecker, PriceCompare } from '../components/cards';
import { BestPlaceToSell, FindDeals } from '../components/Deals';

export default function Lookup() {
  const { open } = useApp();
  const toast = useToast();
  const status = useData<AiStatus>('/api/ai/status');
  const own = useOwnAi();
  const [card, setCard] = useState<CatalogCard | null>(null);
  const [loading, setLoading] = useState(false);
  const [options, setOptions] = useState<CatalogCard[]>([]);
  const cam = useRef<HTMLInputElement>(null);

  async function show(c: CatalogCard) {
    setLoading(true);
    try { setCard(await api.get<CatalogCard>(`/api/catalog/card/${encodeURIComponent(c.id)}`)); } catch { setCard(c); } finally { setLoading(false); }
    setTimeout(() => document.getElementById('card-detail')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50);
  }

  async function snap(files: FileList | null) {
    const f = files?.[0]; if (!f) return;
    setLoading(true); setOptions([]);
    try {
      const { url: photo, data } = await uploadPhotoWithData(f);
      const own = await ownReading({ url: photo, data });
      const r = await api.post<IdentifyResult>('/api/ai/identify', { photo, own: own ?? undefined });
      if (!own) status.reload(); // credits changed
      const first = r.cards[0];
      if (!first?.matches.length) { toast({ tone: 'info', text: "Couldn't match that card. Try searching by name." }); return; }
      setOptions(first.matches);
      await show(first.matches[0]);
    } catch (e: any) { toast({ tone: 'bad', text: e.message }); } finally { setLoading(false); }
  }

  return (
    <div>
      <PageHeader title="Price check 🔍" subtitle="What's it worth? Is it a good deal?" />
      {(status.data?.shopAi || (own.ai?.on ?? false)) && (
        <>
          <button className="mb-4 flex h-20 w-full items-center justify-center gap-3 rounded-3xl bg-gradient-to-br from-brand-600 to-fuchsia-500 text-lg font-black text-white shadow-lg active:scale-95" onClick={() => cam.current?.click()}>
            <Camera className="h-7 w-7" /> Snap a card to price it
          </button>
          <input ref={cam} type="file" accept="image/*" capture="environment" className="sr-only" onChange={(e) => { snap(e.target.files); e.target.value = ''; }} />
        </>
      )}
      <div className="card mb-4"><CatalogSearch onPick={show} pickLabel="See prices for" autoFocus={false} /></div>
      {loading && <div className="card mb-4 flex items-center gap-3"><Loader2 className="h-6 w-6 animate-spin text-brand-600" /> Looking it up…</div>}

      {card && !loading && (
        <div id="card-detail" className="card anim-pop">
          {options.length > 1 && (
            <div className="mb-3 flex gap-2 overflow-x-auto pb-1">
              {options.map((m) => (
                <button key={m.id} onClick={() => show(m)} aria-pressed={card.id === m.id} className={`flex w-20 shrink-0 flex-col items-center rounded-xl p-1 ring-2 ${card.id === m.id ? 'ring-brand-500' : 'ring-transparent'}`}>
                  <CardThumb src={m.imageSmall} className="h-20 w-14" /><span className="line-clamp-1 text-[10px] font-semibold">{m.setName}</span>
                </button>
              ))}
            </div>
          )}
          <div className="flex flex-col gap-4 sm:flex-row">
            <CardThumb src={card.image} alt={card.name} className="mx-auto h-72 w-52 sm:mx-0" />
            <div className="min-w-0 flex-1">
              <h2 className="text-2xl font-black">{card.name}</h2>
              <p className="muted">{card.setName} · {card.number}{card.setTotal ? `/${card.setTotal}` : ''} · {card.rarity}</p>
              <div className="mt-2 text-4xl font-black text-emerald-600 dark:text-emerald-400">{card.marketCents != null ? money(card.marketCents) : 'No price'}</div>
              <p className="muted text-sm">TCGplayer market price{card.marketVariant ? ` (${card.marketVariant})` : ''}</p>
              {card.mine && (
                <div className="mt-3 rounded-2xl bg-brand-50 p-3 text-sm dark:bg-brand-950/40">
                  <b>You:</b> {card.mine.inStock} on your shelf
                  {card.mine.timesSold > 0 && <> · sold {card.mine.timesSold}× for about {money(card.mine.avgSoldCents)} (last {niceDate(card.mine.lastSold || '')})</>}
                </div>
              )}
              <button className="btn-primary mt-3 w-full" onClick={() => open.item(undefined, { card })}>+ Add to my cards</button>
            </div>
          </div>
          <div className="mt-4 grid gap-4 lg:grid-cols-2">
            <FindDeals card={card} />
            <BestPlaceToSell marketCents={card.marketCents} />
            <DealChecker marketCents={card.marketCents} />
            <PriceCompare card={card} />
          </div>
        </div>
      )}
    </div>
  );
}
