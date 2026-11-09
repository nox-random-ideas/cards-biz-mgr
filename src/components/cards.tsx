import { useEffect, useRef, useState } from 'react';
import { Camera, ExternalLink, ImagePlus, Loader2, Search, X } from 'lucide-react';
import { api } from '../lib/api';
import { useApp } from '../lib/app';
import { calcFees, links, money, parseMoney, VARIANT_LABEL } from '../lib/format';
import { uploadPhoto } from '../lib/photo';
import type { CatalogCard } from '../lib/types';
import { MoneyInput, useToast } from './ui';

// ---------------- Photos ----------------
export function PhotoStrip({ photos, onChange, max = 4, label = 'Photos of the actual card' }: {
  photos: string[]; onChange: (p: string[]) => void; max?: number; label?: string;
}) {
  const toast = useToast();
  const [busy, setBusy] = useState(0);
  const camRef = useRef<HTMLInputElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  async function add(files: FileList | null) {
    if (!files?.length) return;
    const list = Array.from(files).slice(0, max - photos.length);
    setBusy((b) => b + list.length);
    const added: string[] = [];
    for (const f of list) {
      try { added.push(await uploadPhoto(f)); } catch (e: any) { toast({ tone: 'bad', text: e.message }); } finally { setBusy((b) => b - 1); }
    }
    if (added.length) onChange([...photos, ...added]);
  }
  return (
    <div className="mb-4">
      <div className="label">{label}</div>
      <div className="flex flex-wrap gap-2">
        {photos.map((p, i) => (
          <div key={p} className="relative">
            <img src={p} alt={`Photo ${i + 1}`} className="h-28 w-20 rounded-xl bg-slate-100 object-cover ring-1 ring-black/10" />
            <button type="button" aria-label="Remove photo" onClick={() => onChange(photos.filter((x) => x !== p))}
              className="absolute -right-2 -top-2 flex h-7 w-7 items-center justify-center rounded-full bg-slate-900 text-white shadow"><X className="h-4 w-4" /></button>
            {i === 0 && <span className="absolute bottom-1 left-1 rounded-md bg-black/60 px-1.5 text-[10px] font-bold text-white">Main</span>}
          </div>
        ))}
        {Array.from({ length: busy }).map((_, i) => (
          <div key={`b${i}`} className="flex h-28 w-20 items-center justify-center rounded-xl bg-slate-100 dark:bg-slate-800"><Loader2 className="h-6 w-6 animate-spin text-brand-500" /></div>
        ))}
        {photos.length + busy < max && (
          <>
            <button type="button" onClick={() => camRef.current?.click()} className="flex h-28 w-20 flex-col items-center justify-center gap-1 rounded-xl border-2 border-dashed border-brand-300 bg-brand-50 text-xs font-bold text-brand-700 dark:border-brand-700 dark:bg-brand-950/30 dark:text-brand-200">
              <Camera className="h-6 w-6" /> Camera
            </button>
            <button type="button" onClick={() => fileRef.current?.click()} className="flex h-28 w-20 flex-col items-center justify-center gap-1 rounded-xl border-2 border-dashed border-slate-300 text-xs font-bold text-slate-600 dark:border-slate-700 dark:text-slate-300">
              <ImagePlus className="h-6 w-6" /> Choose
            </button>
          </>
        )}
      </div>
      <input ref={camRef} type="file" accept="image/*" capture="environment" className="sr-only" onChange={(e) => { add(e.target.files); e.target.value = ''; }} />
      <input ref={fileRef} type="file" accept="image/*" multiple className="sr-only" onChange={(e) => { add(e.target.files); e.target.value = ''; }} />
    </div>
  );
}

export function CardThumb({ src, alt = '', className = 'h-16 w-12', emoji = '🃏' }: { src?: string; alt?: string; className?: string; emoji?: string }) {
  const [broken, setBroken] = useState(false);
  if (!src || broken) {
    return <span className={`flex shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-brand-100 to-zap-300/60 text-2xl dark:from-brand-900 dark:to-brand-800 ${className}`} aria-hidden>{emoji}</span>;
  }
  return <img src={src} alt={alt} loading="lazy" onError={() => setBroken(true)} className={`shrink-0 rounded-lg bg-slate-100 object-cover dark:bg-slate-800 ${className}`} />;
}

// ---------------- Card database search ----------------
export function CatalogSearch({ onPick, initial = '', autoFocus = true, pickLabel = 'Use this card' }: {
  onPick: (c: CatalogCard) => void; initial?: string; autoFocus?: boolean; pickLabel?: string;
}) {
  const [q, setQ] = useState(initial);
  const [results, setResults] = useState<CatalogCard[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const req = useRef(0);

  useEffect(() => {
    const term = q.trim();
    if (term.length < 2) { setResults(null); setError(''); return; }
    const my = ++req.current;
    setLoading(true);
    const t = setTimeout(() => {
      api.get<CatalogCard[]>(`/api/catalog/search?q=${encodeURIComponent(term)}`)
        .then((r) => { if (my === req.current) { setResults(r); setError(''); } })
        .catch((e) => { if (my === req.current) setError(e.message); })
        .finally(() => { if (my === req.current) setLoading(false); });
    }, 450);
    return () => clearTimeout(t);
  }, [q]);

  return (
    <div>
      <div className="relative">
        <Search className="pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-slate-400" />
        <input className="input pl-11" placeholder='Card name, e.g. "Charizard ex 125"' value={q} onChange={(e) => setQ(e.target.value)}
          aria-label="Search the card database" {...(autoFocus ? { 'data-autofocus': true } : {})} />
        {loading && <Loader2 className="absolute right-4 top-1/2 h-5 w-5 -translate-y-1/2 animate-spin text-brand-500" />}
      </div>
      <p className="muted mt-1 text-xs">Tip: add the card number to find the exact one (it's at the bottom of the card, like 125/197).</p>
      {error && <p className="mt-2 rounded-xl bg-rose-50 p-2 text-sm font-semibold text-rose-700 dark:bg-rose-950 dark:text-rose-300">{error}</p>}
      {results && results.length === 0 && !loading && <p className="muted mt-3 text-center text-sm">No cards found. Try just the Pokémon's name.</p>}
      {results && results.length > 0 && (
        <ul className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3">
          {results.map((c) => (
            <li key={c.id}>
              <button type="button" onClick={() => onPick(c)} className="flex w-full flex-col items-center rounded-2xl p-2 text-center ring-1 ring-slate-200 transition hover:bg-brand-50 active:scale-95 dark:ring-slate-700 dark:hover:bg-slate-800" aria-label={`${pickLabel}: ${c.name} ${c.setName} ${c.number}`}>
                <CardThumb src={c.imageSmall} alt={c.name} className="h-36 w-[6.5rem]" />
                <span className="mt-1 line-clamp-1 text-sm font-bold">{c.name}</span>
                <span className="muted line-clamp-1 text-xs">{c.setName} · {c.number}{c.setTotal ? `/${c.setTotal}` : ''}</span>
                <span className="text-sm font-black text-emerald-600 dark:text-emerald-400">{c.marketCents != null ? money(c.marketCents) : '—'}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// ---------------- Prices from other places ----------------
export function PriceCompare({ card, searchName }: { card: CatalogCard; searchName?: string }) {
  const q = searchName || `${card.name} ${card.setName} ${card.number}`;
  const cm = card.cardmarket;
  return (
    <div className="rounded-2xl bg-slate-50 p-3 text-sm dark:bg-slate-800/60">
      <div className="mb-1 flex items-center justify-between"><span className="font-bold">TCGplayer (US)</span>
        {card.tcgplayer?.updated && <span className="muted text-xs">updated {new Date(card.tcgplayer.updated).toLocaleDateString()}</span>}</div>
      {card.tcgplayer?.variants.length ? (
        <table className="w-full text-left">
          <thead className="muted text-xs"><tr><th className="py-1 font-semibold">Version</th><th className="font-semibold">Low</th><th className="font-semibold">Market</th><th className="font-semibold">Mid</th></tr></thead>
          <tbody>
            {card.tcgplayer.variants.map((v) => (
              <tr key={v.variant} className="border-t border-slate-200 dark:border-slate-700">
                <td className="py-1">{VARIANT_LABEL[v.variant] ?? v.variant}</td>
                <td>{v.lowCents != null ? money(v.lowCents) : '—'}</td>
                <td className="font-black text-emerald-600 dark:text-emerald-400">{v.marketCents != null ? money(v.marketCents) : '—'}</td>
                <td>{v.midCents != null ? money(v.midCents) : '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : <p className="muted">No TCGplayer price yet.</p>}
      {cm && (cm.trendCents || cm.avg30Cents) ? (
        <div className="mt-2 flex justify-between border-t border-slate-200 pt-2 dark:border-slate-700">
          <span className="font-bold">Cardmarket (Europe)</span>
          <span>trend €{((cm.trendCents || 0) / 100).toFixed(2)} · 30-day €{((cm.avg30Cents || 0) / 100).toFixed(2)}</span>
        </div>
      ) : null}
      <div className="mt-3 flex flex-wrap gap-2">
        <a className="chip chip-off" href={links.ebaySold(q)} target="_blank" rel="noreferrer">eBay sold <ExternalLink className="h-3.5 w-3.5" /></a>
        <a className="chip chip-off" href={card.tcgplayerUrl || links.tcgplayer(q)} target="_blank" rel="noreferrer">TCGplayer <ExternalLink className="h-3.5 w-3.5" /></a>
        <a className="chip chip-off" href={links.priceCharting(q)} target="_blank" rel="noreferrer">PriceCharting <ExternalLink className="h-3.5 w-3.5" /></a>
        <a className="chip chip-off" href={links.ebayBuy(q)} target="_blank" rel="noreferrer">Cheapest on eBay <ExternalLink className="h-3.5 w-3.5" /></a>
      </div>
      <p className="muted mt-2 text-xs">Prices come from TCGdex and update about daily. "eBay sold" shows what people really paid lately.</p>
    </div>
  );
}

// ---------------- Is this a good deal? ----------------
export function dealVerdict(opts: { askCents: number; marketCents: number; feeCents: number; targetPct: number }) {
  const net = opts.marketCents - opts.feeCents;
  const profit = net - opts.askCents;
  const maxBuy = Math.max(0, Math.floor(net / (1 + opts.targetPct / 100)));
  const pctOfMarket = opts.marketCents > 0 ? Math.round((opts.askCents / opts.marketCents) * 100) : 0;
  const tone: 'great' | 'ok' | 'pass' = opts.askCents <= maxBuy ? 'great' : profit > 0 ? 'ok' : 'pass';
  return { net, profit, maxBuy, pctOfMarket, tone };
}

export function DealChecker({ marketCents: initialMarket }: { marketCents: number | null }) {
  const { settings } = useApp();
  const [ask, setAsk] = useState('');
  const [market, setMarket] = useState(initialMarket != null ? String(initialMarket / 100) : '');
  const [platformId, setPlatformId] = useState(settings.defaultPlatform || settings.platforms[0]?.id);
  useEffect(() => { if (initialMarket != null) setMarket(String(initialMarket / 100)); }, [initialMarket]);
  const plat = settings.platforms.find((p) => p.id === platformId) || settings.platforms[0];
  const askC = parseMoney(ask); const marketC = parseMoney(market);
  const target = settings.targetProfitPct ?? 30;
  const v = askC != null && marketC ? dealVerdict({ askCents: askC, marketCents: marketC, feeCents: calcFees(plat, marketC, 0), targetPct: target }) : null;
  return (
    <div className="rounded-2xl ring-2 ring-zap-400 p-3">
      <div className="mb-2 font-black">🤔 Is it a good deal?</div>
      <div className="grid grid-cols-2 gap-2">
        <label className="text-sm font-semibold">They want<MoneyInput value={ask} onChange={setAsk} ariaLabel="Asking price" /></label>
        <label className="text-sm font-semibold">It sells for<MoneyInput value={market} onChange={setMarket} ariaLabel="Market price" /></label>
      </div>
      <div className="mt-2 flex flex-wrap gap-1">
        {settings.platforms.map((p) => <button key={p.id} type="button" aria-pressed={platformId === p.id} onClick={() => setPlatformId(p.id)} className={`chip h-8 px-3 text-xs ${platformId === p.id ? 'chip-on' : 'chip-off'}`}>Sell on {p.name}</button>)}
      </div>
      {v && (
        <div className={`mt-3 rounded-2xl p-3 ${v.tone === 'great' ? 'bg-emerald-50 dark:bg-emerald-950/50' : v.tone === 'ok' ? 'bg-amber-50 dark:bg-amber-950/40' : 'bg-rose-50 dark:bg-rose-950/40'}`}>
          <div className="text-lg font-black">{v.tone === 'great' ? '✅ Great deal, buy it!' : v.tone === 'ok' ? '🤏 Small profit, try to haggle' : '🛑 Pass, you would lose money'}</div>
          <div className="mt-1 text-sm">After {plat?.name} fees you'd get <b>{money(v.net)}</b> → profit <b className={v.profit >= 0 ? 'pos' : 'neg'}>{money(v.profit, { sign: true })}</b>.</div>
          <div className="text-sm">Pay <b>{money(v.maxBuy)}</b> or less to make your {target}% goal. (They're asking {v.pctOfMarket}% of market.)</div>
        </div>
      )}
    </div>
  );
}
