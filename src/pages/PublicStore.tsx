import { useEffect, useState } from 'react';
import { CalendarPlus, ExternalLink, Radio } from 'lucide-react';
import { Link, useParams } from 'react-router-dom';
import { api, ApiError } from '../lib/api';
import { SUPPORT_URL } from '../lib/support';
import { setCurrency, money } from '../lib/format';
import { icsFile, showWhen, todayIn } from '../lib/zoned';
import type { PublicShopCard, PublicStore } from '../lib/types';
import { CardThumb } from '../components/cards';

const LINK_EMOJI: Record<string, string> = { whatnot: '🔴', tiktok: '🎵', youtube: '▶️', twitch: '🟣', instagram: '📸', facebook: '👍', x: '✖️', ebay: '🛒', discord: '💬', website: '🌐' };

function Footer({ refSlug }: { refSlug?: string }) {
  return (
    <footer className="mt-10 pb-8 text-center text-sm">
      <a href={refSlug ? `/?ref=${encodeURIComponent(refSlug)}` : '/'} className="inline-flex min-h-[44px] items-center gap-2 rounded-full bg-slate-900 px-5 font-bold text-white dark:bg-white dark:text-slate-900">
        🃏 Make your own free card shop page
      </a>
      <p className="muted mt-3">Made with Card Shop HQ · <Link className="underline" to="/discover">Find more shops</Link> · <Link className="underline" to="/terms">Terms</Link> · <Link className="underline" to="/privacy">Privacy</Link>{SUPPORT_URL && <> · <a className="underline" href={SUPPORT_URL} target="_blank" rel="noopener noreferrer">Support Card Shop HQ</a></>}</p>
      <p className="muted mx-auto mt-2 max-w-sm text-xs">Shops are run by independent sellers. Card Shop HQ isn't part of any sale. Not affiliated with Nintendo, The Pokémon Company, Whatnot or any marketplace.</p>
    </footer>
  );
}

/** A shop's public page (the "link in bio"). */
export default function PublicStorePage() {
  const { slug = '' } = useParams();
  const [s, setS] = useState<PublicStore | null>(null);
  const [error, setError] = useState('');
  const [tick, setTick] = useState(0);
  useEffect(() => {
    setS(null); setError('');
    api.get<PublicStore>(`/api/public/s/${encodeURIComponent(slug)}`)
      .then((d) => { setCurrency(d.currency); setS(d); document.title = `${d.name} · Card Shop HQ`; })
      .catch((e) => setError(e instanceof ApiError && e.status === 404 ? 'missing' : e.message || 'error'));
  }, [slug, tick]);

  if (error && error !== 'missing') {
    return (
      <div className="mx-auto max-w-md px-4 pt-16 text-center">
        <div className="text-5xl">😕</div>
        <h1 className="mt-3 text-2xl font-black">Couldn't load this page</h1>
        <p className="muted mt-1">{error}</p>
        <button className="btn-primary mt-4" onClick={() => setTick((t) => t + 1)}>Try again</button>
      </div>
    );
  }
  if (error) {
    return (
      <div className="mx-auto max-w-md px-4 pt-16 text-center">
        <div className="text-5xl">🔍</div>
        <h1 className="mt-3 text-2xl font-black">Shop not found</h1>
        <p className="muted mt-1">This page may have moved or isn't live right now.</p>
        <Link to="/discover" className="btn-primary mt-4">See other shops</Link>
        <Footer />
      </div>
    );
  }
  if (!s) return <div className="flex min-h-dvh items-center justify-center"><div className="h-10 w-10 animate-spin rounded-full border-4 border-brand-200 border-t-brand-600" /></div>;

  const next = s.shows[0];
  function addToCalendar(sh: PublicStore['shows'][number]) {
    const blob = new Blob([icsFile({ title: sh.title, date: sh.date, time: sh.time, tz: s!.tz, url: `${location.origin}/s/${s!.slug}`, shop: s!.name })], { type: 'text/calendar' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = `${s!.slug}-live.ics`; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  return (
    <div className="mx-auto max-w-xl px-4 pt-8">
      <header className="text-center">
        {s.avatar ? <img src={s.avatar} alt="" className="mx-auto h-24 w-24 rounded-full object-cover ring-4 ring-white shadow-lg dark:ring-slate-800" />
          : <div className="mx-auto flex h-24 w-24 items-center justify-center rounded-full bg-gradient-to-br from-brand-500 to-fuchsia-500 text-4xl shadow-lg">🃏</div>}
        <h1 className="mt-3 text-3xl font-black">{s.name}</h1>
        {s.tagline && <p className="mt-1 text-lg font-semibold">{s.tagline}</p>}
        {s.bio && <p className="muted mx-auto mt-2 max-w-md whitespace-pre-line">{s.bio}</p>}
      </header>

      {next && (
        <section className="mt-6 rounded-3xl bg-gradient-to-br from-rose-500 to-fuchsia-600 p-5 text-white shadow-lg">
          <div className="flex items-center gap-2 text-sm font-bold uppercase tracking-wide"><Radio className="h-4 w-4" /> Next live show</div>
          <div className="mt-1 text-2xl font-black">{next.title}</div>
          <div className="font-semibold">{showWhen(next.date, next.time, s.tz).shop}{next.where ? ` on ${next.where}` : ''}</div>
          {showWhen(next.date, next.time, s.tz).mine && <div className="text-sm opacity-90">That's {showWhen(next.date, next.time, s.tz).mine} where you are</div>}
          <div className="mt-3 grid grid-cols-2 gap-2">
            {next.url && <a href={next.url} rel="noopener noreferrer" className="btn h-12 bg-white text-rose-600">Watch live</a>}
            <button className={`btn h-12 bg-white/20 text-white ${next.url ? '' : 'col-span-2'}`} onClick={() => addToCalendar(next)}><CalendarPlus className="h-5 w-5" /> Remind me</button>
          </div>
        </section>
      )}

      {s.links.length > 0 && (
        <section className="mt-6 space-y-3">
          {s.links.map((l) => (
            <a key={l.key} href={l.url} rel="noopener noreferrer" className="flex min-h-[56px] items-center justify-between rounded-2xl bg-white px-5 font-bold shadow-sm ring-1 ring-slate-200 transition active:scale-[.98] dark:bg-slate-900 dark:ring-slate-700">
              <span><span className="mr-2" aria-hidden>{LINK_EMOJI[l.key] || '🔗'}</span>{l.key === 'website' ? 'Website' : `${s.name} on ${l.label}`}</span>
              <ExternalLink className="h-5 w-5 opacity-50" />
            </a>
          ))}
        </section>
      )}

      {s.shows.length > 1 && (
        <section className="mt-6">
          <h2 className="mb-2 text-lg font-black">Coming up</h2>
          <ul className="space-y-2">
            {s.shows.slice(1).map((sh, i) => (
              <li key={i} className="flex items-center justify-between gap-2 rounded-2xl bg-white p-3 ring-1 ring-slate-200 dark:bg-slate-900 dark:ring-slate-700">
                <span className="min-w-0"><b className="block truncate">{sh.title}</b><span className="muted text-sm">{showWhen(sh.date, sh.time, s.tz).shop}{sh.where ? ` · ${sh.where}` : ''}</span></span>
                <button className="btn-ghost h-11 w-11 shrink-0 p-0" aria-label={`Remind me about ${sh.title}`} onClick={() => addToCalendar(sh)}><CalendarPlus className="h-5 w-5" /></button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {s.featured.length > 0 && (
        <section className="mt-6">
          <h2 className="mb-2 text-lg font-black">🔥 Featured cards</h2>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {s.featured.map((f) => (
              <div key={f.id} className="rounded-2xl bg-white p-2 ring-1 ring-slate-200 dark:bg-slate-900 dark:ring-slate-700">
                <CardThumb src={f.image} alt={f.name} className="aspect-[5/7] h-auto w-full" />
                <div className="mt-1 line-clamp-2 text-sm font-bold">{f.name}</div>
                <div className="muted line-clamp-1 text-xs">{[f.set, f.number && `#${f.number}`, f.condition].filter(Boolean).join(' · ')}</div>
                {f.price != null && <div className="font-black text-emerald-600 dark:text-emerald-400">{money(f.price)}</div>}
              </div>
            ))}
          </div>
          {s.live && <a href={s.live.url} rel="noopener noreferrer" className="btn-primary mt-3 h-12 w-full">Want one? Find us on {s.live.label}</a>}
        </section>
      )}

      {s.more.length > 0 && (
        <section className="mt-8">
          <h2 className="mb-2 text-lg font-black">More card shops</h2>
          <ShopCards shops={s.more} />
        </section>
      )}
      <Footer refSlug={s.slug} />
    </div>
  );
}

function ShopCards({ shops }: { shops: PublicShopCard[] }) {
  const today = todayIn();
  return (
    <div className="grid gap-2 sm:grid-cols-2">
      {shops.map((m) => (
        <Link key={m.slug} to={`/s/${m.slug}`} className="flex min-h-[64px] items-center gap-3 rounded-2xl bg-white p-3 ring-1 ring-slate-200 transition active:scale-[.98] dark:bg-slate-900 dark:ring-slate-700">
          {m.avatar ? <img src={m.avatar} alt="" className="h-12 w-12 shrink-0 rounded-full object-cover" /> : <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-brand-100 text-2xl dark:bg-brand-900">🃏</span>}
          <span className="min-w-0">
            <b className="block truncate">{m.name}</b>
            <span className="muted block truncate text-sm">{m.nextShow && m.nextShow.slice(0, 10) >= today ? `🔴 Live ${new Date(`${m.nextShow.slice(0, 10)}T12:00:00`).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })}` : m.tagline || 'Card shop'}</span>
          </span>
        </Link>
      ))}
    </div>
  );
}

/** Public list of shops that chose to be listed. */
export function DiscoverPage() {
  const [shops, setShops] = useState<PublicShopCard[] | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    document.title = 'Discover card shops · Card Shop HQ';
    api.get<PublicShopCard[]>('/api/public/discover').then(setShops).catch((e) => setError(e.message));
  }, []);
  return (
    <div className="mx-auto max-w-2xl px-4 pt-8">
      <h1 className="text-3xl font-black">Discover card shops 🃏</h1>
      <p className="muted mt-1">Independent Pokémon card sellers and their live shows. Shops going live soon are at the top.</p>
      <div className="mt-5">
        {error ? <p className="card">{error}</p> : !shops ? <p className="muted">Loading…</p>
          : shops.length ? <ShopCards shops={shops} /> : <p className="card">No shops listed yet. Yours could be the first!</p>}
      </div>
      <Footer />
    </div>
  );
}
