import { useState } from 'react';
import { ExternalLink, Loader2, Search } from 'lucide-react';
import { api, useData } from '../lib/api';
import { useApp } from '../lib/app';
import { calcFees, money } from '../lib/format';
import type { CatalogCard } from '../lib/types';
import { dealVerdict } from './cards';
import { useToast } from './ui';

type Listing = { url: string; source: string; title: string; snippet: string; snippetCents: number | null };
type Checked = { priceCents: number | null; shippingCents: number | null; available: boolean; auction: boolean; graded: boolean; grade: string; single: boolean; condition: string };
type DealStatus = { enabled: boolean; prices: { search: number; price: number }; balance: number };

// Titles that mean it isn't one plain card (so the single-card market price doesn't apply).
const NOT_A_RAW_SINGLE = /\b(psa|cgc|bgs|sgc|tag|graded|slab|jumbo|oversized|sealed|lot|bundle|booster|box|tin|binder|proxy|custom|replica|orica)\b/i;
const credits = (n: number) => `${n} credit${n === 1 ? '' : 's'}`;

/** "Find it for sale": live listings for this card on eBay, Whatnot, TCGplayer and Mercari, rated against market. */
export function FindDeals({ card }: { card: CatalogCard }) {
  const { settings, role } = useApp();
  const toast = useToast();
  const status = useData<DealStatus>('/api/deals/status');
  const [listings, setListings] = useState<Listing[] | null>(null);
  const [checked, setChecked] = useState<Record<string, Checked>>({});
  const [busy, setBusy] = useState<string>('');
  const [cardId, setCardId] = useState(card.id);
  if (cardId !== card.id) { setCardId(card.id); setListings(null); setChecked({}); }

  if (!status.data?.enabled || role === 'viewer') return null;
  const st = status.data;
  const plat = settings.platforms.find((p) => p.id === settings.defaultPlatform) || settings.platforms[0];
  const market = card.marketCents;

  async function search() {
    setBusy('search');
    try {
      const r = await api.post<{ listings: Listing[]; credits: number; balance: number }>('/api/deals/search', { catalog_id: card.id });
      setListings(r.listings); setChecked({});
      toast({ tone: r.listings.length ? 'good' : 'info', text: r.listings.length ? `Found ${r.listings.length} listings · ${credits(r.credits)} used`
        : r.credits ? `No listings found right now · ${credits(r.credits)} used (today's free tries are used up).` : 'No listings found right now (no credits used).' });
      status.reload();
    } catch (e: any) { toast({ tone: 'bad', text: e.message }); } finally { setBusy(''); }
  }
  async function check(l: Listing) {
    setBusy(l.url);
    try {
      const r = await api.post<Checked & { credits: number }>('/api/deals/price', { url: l.url });
      setChecked((c) => ({ ...c, [l.url]: r }));
      if (r.priceCents == null) {
        toast({ tone: 'info', text: r.credits ? `Couldn't read a price on that page · ${credits(r.credits)} used (today's free tries are used up). Open it to see.` : "Couldn't read a price on that page (no credits used). Open it to see." });
      }
      status.reload();
    } catch (e: any) { toast({ tone: 'bad', text: e.message }); } finally { setBusy(''); }
  }

  return (
    <div className="rounded-2xl p-3 ring-2 ring-emerald-400">
      <div className="flex items-center justify-between gap-2">
        <div className="font-black">🛒 Find it for sale</div>
        <span className="muted text-xs">{st.balance.toLocaleString()} credits left</span>
      </div>
      {!listings ? (
        <>
          <p className="muted mt-1 text-sm">Search eBay, Whatnot, TCGplayer and Mercari for this card, and see which listings are a good buy.</p>
          <button className="btn-green mt-2 h-11 w-full" onClick={search} disabled={busy === 'search'}>
            {busy === 'search' ? <><Loader2 className="h-5 w-5 animate-spin" /> Searching…</> : <><Search className="h-5 w-5" /> Find listings · {credits(st.prices.search)}</>}
          </button>
        </>
      ) : (
        <>
          {!listings.length && <p className="muted mt-2 text-sm">Nothing for sale found right now. Try again later.</p>}
          <ul className="mt-2 space-y-2">
            {listings.map((l) => {
              const c = checked[l.url];
              const price = c?.priceCents ?? l.snippetCents;
              const total = price != null ? price + (c?.shippingCents ?? 0) : null;
              const different = c ? (c.graded || !c.single) : NOT_A_RAW_SINGLE.test(l.title);
              const v = total != null && market && !different && (!c || c.available)
                ? dealVerdict({ askCents: total, marketCents: market, feeCents: calcFees(plat, market, 0), targetPct: settings.targetProfitPct ?? 30 }) : null;
              return (
                <li key={l.url} className="rounded-xl bg-slate-50 p-3 dark:bg-slate-800/60">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <span className="mr-1 rounded-md bg-slate-900 px-1.5 py-0.5 text-[10px] font-bold text-white dark:bg-slate-200 dark:text-slate-900">{l.source}</span>
                      <span className="text-sm font-semibold">{l.title}</span>
                    </div>
                    <div className="shrink-0 text-right">
                      {price != null ? (
                        <div className="text-lg font-black">{c?.priceCents != null ? money(c.priceCents) : `~${money(price)}`}</div>
                      ) : <div className="muted text-sm">price?</div>}
                      {c?.shippingCents ? <div className="muted text-xs">+{money(c.shippingCents)} ship</div> : c?.shippingCents === 0 ? <div className="muted text-xs">free ship</div> : null}
                    </div>
                  </div>
                  {c && (
                    <p className="muted mt-1 text-xs">
                      {!c.available ? '⛔ Sold or ended · ' : c.auction ? '⏱️ Auction (price can go up) · ' : ''}
                      {c.graded ? `🏅 Graded ${c.grade} · ` : ''}{!c.single ? '📦 Not a single card · ' : ''}{c.condition}
                    </p>
                  )}
                  {different && <p className="mt-1 text-xs font-semibold text-amber-700 dark:text-amber-300">👀 {c ? 'Not' : 'Looks like it isn\'t'} a plain single card (graded, jumbo, sealed or a lot), so it can't be compared to the market price.</p>}
                  {v && (
                    <p className={`mt-1 text-sm font-bold ${v.tone === 'great' ? 'text-emerald-700 dark:text-emerald-300' : v.tone === 'ok' ? 'text-amber-700 dark:text-amber-300' : 'text-rose-700 dark:text-rose-300'}`}>
                      {v.tone === 'great' ? '✅ Great deal' : v.tone === 'ok' ? '🤏 Small profit' : '🛑 Pass'}
                      <span className="font-normal"> · profit {money(v.profit, { sign: true })} after {plat?.name} fees{!c ? ' (price from the search preview 👀 check it)' : ''}</span>
                    </p>
                  )}
                  <div className="mt-2 flex gap-2">
                    {!c && <button className="btn-soft h-10 flex-1 text-sm" disabled={!!busy} onClick={() => check(l)}>{busy === l.url ? <><Loader2 className="h-4 w-4 animate-spin" /> Reading…</> : `Check price · ${credits(st.prices.price)}`}</button>}
                    <a className="btn-ghost h-10 flex-1 text-sm" href={l.url} target="_blank" rel="noopener noreferrer nofollow">Open <ExternalLink className="h-4 w-4" /></a>
                  </div>
                </li>
              );
            })}
          </ul>
          <button className="btn-ghost mt-2 h-10 w-full text-sm" onClick={search} disabled={busy === 'search'}>Search again · {credits(st.prices.search)}</button>
          <p className="muted mt-1 text-xs">Listings come from public search results and can change fast. Always check the seller, photos and condition before you buy.</p>
        </>
      )}
    </div>
  );
}

/** Where you keep the most after fees, at today's market price. */
export function BestPlaceToSell({ marketCents }: { marketCents: number | null }) {
  const { settings } = useApp();
  if (!marketCents) return null;
  const rows = settings.platforms
    .map((p) => { const fees = calcFees(p, marketCents, 0); return { id: p.id, name: p.name, fees, keep: marketCents - fees }; })
    .sort((a, b) => b.keep - a.keep);
  return (
    <div className="rounded-2xl p-3 ring-2 ring-brand-300">
      <div className="font-black">💰 Best place to sell</div>
      <p className="muted mb-2 text-sm">If it sells for {money(marketCents)} (market price), you keep:</p>
      <ul className="space-y-1">
        {rows.map((r, i) => (
          <li key={r.id} className={`flex items-center justify-between rounded-xl px-3 py-2 text-sm ${i === 0 ? 'bg-emerald-50 font-bold dark:bg-emerald-950/40' : 'bg-slate-50 dark:bg-slate-800/60'}`}>
            <span>{i === 0 ? '🏆 ' : ''}{r.name}</span>
            <span><span className="muted mr-2 text-xs font-normal">fees {money(r.fees)}</span>{money(r.keep)}</span>
          </li>
        ))}
      </ul>
      <p className="muted mt-2 text-xs">Uses the fees in Settings. Live auctions can sell above or below market.</p>
    </div>
  );
}
