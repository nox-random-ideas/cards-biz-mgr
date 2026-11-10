import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Check, Copy, Download, ExternalLink, ImagePlus, Loader2, Share2, X } from 'lucide-react';
import QRCode from 'qrcode';
import { api, useData } from '../lib/api';
import { can, useApp } from '../lib/app';
import { money } from '../lib/format';
import { uploadPhoto } from '../lib/photo';
import { showWhen, todayIn } from '../lib/zoned';
import type { Item, Show, StorefrontEdit } from '../lib/types';
import { PageHeader, useToast } from '../components/ui';
import { CardThumb } from '../components/cards';

type Form = Pick<StorefrontEdit, 'slug' | 'published' | 'listed' | 'tagline' | 'bio' | 'avatar' | 'links' | 'featured' | 'showPrices' | 'tz'>;
const pick = (d: StorefrontEdit): Form => ({ slug: d.slug, published: d.published, listed: d.listed, tagline: d.tagline, bio: d.bio, avatar: d.avatar, links: { ...d.links }, featured: [...d.featured], showPrices: d.showPrices, tz: d.tz });
const HINT: Record<string, string> = { whatnot: '@yourname', tiktok: '@yourname', youtube: '@yourchannel', twitch: 'yourname', instagram: '@yourname', facebook: 'page name or link', x: '@yourname', ebay: 'store name', discord: 'https://discord.gg/…', website: 'https://…' };
const browserTz = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; } catch { return 'UTC'; } };

/** The shop's public page: one link for every bio, with live shows and featured cards. */
export default function StorefrontPage() {
  const { role } = useApp();
  const toast = useToast();
  const canEdit = can(role, 'settings');
  const { data, error, reload } = useData<StorefrontEdit>('/api/storefront');
  const shows = useData<Show[]>('/api/shows');
  const [f, setF] = useState<Form | null>(null);
  const [state, setState] = useState<'saved' | 'dirty' | 'saving' | 'error'>('saved');
  const [problem, setProblem] = useState('');
  const [problems, setProblems] = useState<Record<string, string>>({});
  const latest = useRef<Form | null>(null);
  latest.current = f;
  const seq = useRef(0);
  const [items, setItems] = useState<StorefrontEdit['featuredItems']>([]);

  useEffect(() => {
    if (data && !f) {
      const start = pick(data);
      if (!data.saved) start.tz = browserTz();
      setF(start); setItems(data.featuredItems);
    }
  }, [data, f]);

  // Unsaved changes are saved automatically a moment after you stop typing.
  const save = useCallback(async (next: Form) => {
    const my = ++seq.current;
    setState('saving');
    try {
      const r = await api.put<StorefrontEdit>('/api/storefront', next);
      if (my !== seq.current) return;
      setState('saved'); setProblem(''); setProblems(r.problems || {}); setItems(r.featuredItems); reload();
    } catch (e: any) {
      if (my !== seq.current) return;
      setState('error'); setProblem(e.message);
    }
  }, [reload]);
  // Leaving the page with a change still waiting? Save it on the way out.
  const pending = useRef(false);
  pending.current = state === 'dirty';
  useEffect(() => () => { if (pending.current && latest.current) api.put('/api/storefront', latest.current).catch(() => {}); }, []);
  useEffect(() => {
    if (!f || state !== 'dirty') return;
    const t = setTimeout(() => save(f), 900);
    return () => clearTimeout(t);
  }, [f, state, save]);
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => { if (state === 'dirty' || state === 'saving' || state === 'error') { e.preventDefault(); } };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [state]);

  const set = (patch: Partial<Form>) => { setF((x) => (x ? { ...x, ...patch } : x)); setState('dirty'); };
  const url = data ? `${location.origin}/s/${data.slug}` : '';

  if (error) return <div className="card">{error}</div>;
  if (!data || !f) return <div className="card flex items-center gap-2"><Loader2 className="h-5 w-5 animate-spin" /> Loading…</div>;

  async function goLive(on: boolean) {
    if (!f) return;
    if (on && !Object.values(f.links).some((v) => v.trim())) { toast({ tone: 'info', text: 'Add at least one place people can find you first (like Whatnot or TikTok).' }); return; }
    const next = { ...f, published: on };
    seq.current++;
    setState('saving');
    try {
      // Hiding always works, even if something else on the page needs fixing.
      const r = on ? await api.put<StorefrontEdit>('/api/storefront', next) : await api.post<StorefrontEdit>('/api/storefront/hide');
      setF((x) => (x ? { ...x, published: r.published } : x));
      setState(on ? 'saved' : 'dirty'); setProblem(''); setProblems(r.problems || {}); setItems(r.featuredItems); reload();
      if (on && !r.published) toast({ tone: 'bad', text: Object.values(r.problems || {})[0] || "Couldn't make it live yet." });
      else toast({ tone: 'good', text: on ? 'Your shop page is live 🎉 Share the link!' : 'Your shop page is hidden now.' });
    } catch (e: any) { setState('error'); setProblem(e.message); toast({ tone: 'bad', text: e.message }); }
  }
  const issues = Object.values(problems);

  return (
    <div className="max-w-2xl pb-28">
      <PageHeader title="Your shop page 🏪" subtitle="One link for your bio: your channels, next live show and best cards." />
      {!canEdit && <p className="card mb-4 text-sm">🔒 Only the owner or a manager can change the shop page.</p>}

      {data.published ? <ShareKit url={url} data={data} shows={shows.data || []} name={data.name} /> : (
        <section className="card mb-4 ring-2 ring-brand-300">
          <h2 className="text-lg font-black">Get your own link in 3 steps</h2>
          <ol className="mt-2 space-y-1 text-sm">
            <li>{Object.values(f.links).some((v) => v.trim()) ? '✅' : '1️⃣'} Add where people can find you (Whatnot, TikTok…)</li>
            <li>{f.featured.length ? '✅' : '2️⃣'} Pick a few cards to show off (optional)</li>
            <li>3️⃣ Tap <b>Make it live</b> and put the link in your bios</li>
          </ol>
          <p className="muted mt-2 text-sm">Your upcoming shows from the Grow page appear on it automatically.</p>
        </section>
      )}

      <fieldset disabled={!canEdit} className="contents">
        <section className="card mb-4">
          <h2 className="mb-2 text-lg font-black">Your link</h2>
          <div className="flex items-center rounded-2xl bg-slate-50 pl-3 ring-1 ring-slate-200 focus-within:ring-2 focus-within:ring-brand-500 dark:bg-slate-800 dark:ring-slate-700">
            <span className="muted shrink-0 text-sm">{location.host}/s/</span>
            <input className="h-12 min-w-0 flex-1 bg-transparent pr-3 font-bold outline-none" value={f.slug} aria-label="Your page link"
              onChange={(e) => set({ slug: e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 30) })} />
          </div>
          {problems.slug ? <p className="mt-1 text-sm font-semibold text-rose-600">{problems.slug} (your link is still <b>/s/{data.slug}</b>)</p>
            : <p className="muted mt-1 text-xs">Letters, numbers and dashes. If you change it, old links stop working.</p>}
        </section>

        <section className="card mb-4">
          <h2 className="mb-3 text-lg font-black">About your shop</h2>
          <div className="flex items-center gap-4">
            <Avatar url={f.avatar} onChange={(avatar) => set({ avatar })} />
            <div className="min-w-0 flex-1">
              <label className="label" htmlFor="sf-tag">Short line</label>
              <input id="sf-tag" className="input" maxLength={80} placeholder="Fresh pulls every Friday 🔥" value={f.tagline} onChange={(e) => set({ tagline: e.target.value })} />
            </div>
          </div>
          <label className="label mt-3" htmlFor="sf-bio">A bit more (optional)</label>
          <textarea id="sf-bio" className="input min-h-[96px] py-2" maxLength={400} placeholder="What you sell, when you go live, what makes your shows fun." value={f.bio} onChange={(e) => set({ bio: e.target.value })} />
          <p className="muted mt-1 text-xs">🔒 This page is public. Don't put full names, school, address or phone numbers here.</p>
        </section>

        <section className="card mb-4">
          <h2 className="mb-1 text-lg font-black">Where people can find you</h2>
          <p className="muted mb-3 text-sm">Type your @name or paste your profile link. Leave the rest empty.</p>
          <div className="grid gap-2 sm:grid-cols-2">
            {Object.entries(data.channels).map(([k, ch]) => (
              <label key={k} className="block">
                <span className="text-sm font-semibold">{ch.label}</span>
                <input className="input mt-0.5 h-11" placeholder={HINT[k]} value={f.links[k] || ''} autoCapitalize="none" autoCorrect="off" spellCheck={false}
                  onChange={(e) => set({ links: { ...f.links, [k]: e.target.value } })} aria-invalid={Boolean(problems[`links.${k}`])} />
                {problems[`links.${k}`] && <span className="mt-0.5 block text-xs font-semibold text-rose-600">{problems[`links.${k}`]}</span>}
              </label>
            ))}
          </div>
        </section>

        <Featured ids={f.featured} known={items} showPrices={f.showPrices} onChange={(featured) => set({ featured })} onPrices={(showPrices) => set({ showPrices })} />

        <section className="card mb-4 space-y-2">
          <h2 className="text-lg font-black">Who can see it</h2>
          <label className="flex min-h-[44px] items-center gap-3 text-sm font-semibold">
            <input type="checkbox" className="h-5 w-5" checked={f.listed} onChange={(e) => set({ listed: e.target.checked })} />
            List my shop on Discover, so new buyers can find me (recommended)
          </label>
          <p className="muted text-sm">Show times are in <b>{f.tz.replace(/_/g, ' ')}</b>.{f.tz !== browserTz() && <> <button className="font-bold underline" onClick={() => set({ tz: browserTz() })}>Use my time zone ({browserTz().replace(/_/g, ' ')})</button></>}</p>
        </section>
      </fieldset>

      {canEdit && (
        <div className="fixed inset-x-0 bottom-[4.6rem] z-30 px-4 md:bottom-4 md:left-60">
          <div className="mx-auto flex max-w-2xl items-center gap-3 rounded-3xl bg-slate-900 p-3 pl-5 text-white shadow-2xl">
            <div className="min-w-0 flex-1 text-sm" role="status">
              {state === 'saving' ? 'Saving…' : state === 'dirty' ? 'Saving soon…' : state === 'error' ? <span className="text-amber-300">⚠️ {problem}</span>
                : issues.length ? <span className="text-amber-300">⚠️ Saved, but {issues.length === 1 ? 'one thing needs' : `${issues.length} things need`} fixing: {issues[0]}</span>
                : data.published ? <span>✅ Live at <b>/s/{data.slug}</b></span> : <span>Saved · not live yet</span>}
            </div>
            {data.published
              ? <button className="btn-ghost h-12 text-white" onClick={() => goLive(false)}>Hide page</button>
              : <button className="btn-green h-12" onClick={() => goLive(true)} disabled={state === 'saving'}>Make it live</button>}
          </div>
        </div>
      )}
    </div>
  );
}

function Avatar({ url, onChange }: { url: string; onChange: (u: string) => void }) {
  const toast = useToast();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  return (
    <div className="shrink-0 text-center">
      <button type="button" className="relative flex h-20 w-20 items-center justify-center overflow-hidden rounded-full bg-brand-100 ring-2 ring-brand-300 dark:bg-brand-900" onClick={() => input.current?.click()} aria-label="Choose shop picture">
        {busy ? <Loader2 className="h-6 w-6 animate-spin" /> : url ? <img src={url} alt="" className="h-full w-full object-cover" /> : <ImagePlus className="h-7 w-7 text-brand-600" />}
      </button>
      {url && <button type="button" className="muted mt-1 text-xs underline" onClick={() => onChange('')}>Remove</button>}
      <input ref={input} type="file" accept="image/*" className="sr-only" onChange={async (e) => {
        const file = e.target.files?.[0]; e.target.value = '';
        if (!file) return;
        setBusy(true);
        try { onChange(await uploadPhoto(file)); } catch (err: any) { toast({ tone: 'bad', text: err.message }); } finally { setBusy(false); }
      }} />
    </div>
  );
}

function Featured({ ids, known, showPrices, onChange, onPrices }: { ids: number[]; known: StorefrontEdit['featuredItems']; showPrices: boolean; onChange: (ids: number[]) => void; onPrices: (v: boolean) => void }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const stock = useData<Item[]>(open ? '/api/items?status=instock' : null);
  const byId = useMemo(() => {
    const m = new Map<number, { id: number; name: string; set_name: string; price_cents: number; image_url: string; photo?: string; photos?: string[] }>();
    for (const i of known) m.set(i.id, i);
    for (const i of stock.data || []) m.set(i.id, { ...i, photo: i.photos?.[0] });
    return m;
  }, [known, stock.data]);
  const list = (stock.data || []).filter((i) => i.qty > 0 && i.kind !== 'lot' && (!q || `${i.name} ${i.set_name}`.toLowerCase().includes(q.toLowerCase())));
  const toggle = (id: number) => onChange(ids.includes(id) ? ids.filter((x) => x !== id) : ids.length >= 12 ? ids : [...ids, id]);
  return (
    <section className="card mb-4">
      <h2 className="text-lg font-black">🔥 Featured cards <span className="muted text-sm font-semibold">{ids.length}/12</span></h2>
      <p className="muted mb-3 text-sm">Show off your best cards. Sold-out cards hide themselves. The first photo of each card becomes public.</p>
      {ids.length > 0 && (
        <div className="mb-3 grid grid-cols-3 gap-2 sm:grid-cols-4">
          {ids.map((id) => {
            const i = byId.get(id);
            return (
              <div key={id} className="relative rounded-xl bg-slate-50 p-1 dark:bg-slate-800/60">
                <CardThumb src={i?.photo || i?.image_url} alt={i?.name} className="aspect-[5/7] h-auto w-full" />
                <div className="line-clamp-1 text-xs font-semibold">{i?.name ?? 'Card'}</div>
                <button type="button" className="absolute -right-1 -top-1 flex h-8 w-8 items-center justify-center rounded-full bg-slate-900 text-white" aria-label={`Remove ${i?.name ?? 'card'}`} onClick={() => toggle(id)}><X className="h-4 w-4" /></button>
              </div>
            );
          })}
        </div>
      )}
      {!open ? <button type="button" className="btn-soft h-11 w-full" onClick={() => setOpen(true)}>+ Pick cards to feature</button> : (
        <div className="anim-pop">
          <input className="input h-11" placeholder="Search your cards" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search your cards" />
          <ul className="mt-2 max-h-80 divide-y divide-slate-100 overflow-y-auto dark:divide-slate-800">
            {stock.loading && !stock.data && <li className="py-3 text-sm">Loading…</li>}
            {stock.data && !list.length && <li className="muted py-3 text-sm">No cards in stock match.</li>}
            {list.slice(0, 100).map((i) => (
              <li key={i.id}>
                <label className="flex min-h-[52px] items-center gap-3 py-1">
                  <input type="checkbox" className="h-5 w-5" checked={ids.includes(i.id)} disabled={!ids.includes(i.id) && ids.length >= 12} onChange={() => toggle(i.id)} />
                  <CardThumb src={i.photos?.[0] || i.image_url} className="h-12 w-9" />
                  <span className="min-w-0 flex-1"><b className="block truncate text-sm">{i.name}</b><span className="muted block truncate text-xs">{i.set_name}{i.price_cents ? ` · ${money(i.price_cents)}` : ''}</span></span>
                </label>
              </li>
            ))}
          </ul>
          <button type="button" className="btn-primary mt-2 h-11 w-full" onClick={() => setOpen(false)}>Done</button>
        </div>
      )}
      <label className="mt-3 flex min-h-[44px] items-center gap-3 text-sm font-semibold">
        <input type="checkbox" className="h-5 w-5" checked={showPrices} onChange={(e) => onPrices(e.target.checked)} /> Show my prices
      </label>
    </section>
  );
}

/** Copy, share, QR code and ready-to-post captions, plus how the page is doing. */
function ShareKit({ url, data, shows, name }: { url: string; data: StorefrontEdit; shows: Show[]; name: string }) {
  const toast = useToast();
  const [qr, setQr] = useState('');
  const [copied, setCopied] = useState('');
  useEffect(() => { QRCode.toDataURL(url, { width: 512, margin: 2 }).then(setQr).catch(() => setQr('')); }, [url]);
  const today = todayIn(data.tz);
  const next = shows.filter((s) => s.status === 'planned' && s.date >= today).sort((a, b) => `${a.date}${a.time}`.localeCompare(`${b.date}${b.time}`))[0];
  const captions = [
    next && `🔴 LIVE ${showWhen(next.date, next.time, data.tz).shop}! "${next.title}". Come hang out, rip packs and grab deals 🃏 All my links: ${url}`,
    `🃏 New cards just landed at ${name}! See what's in and when I'm live next: ${url}`,
    `Looking for Pokémon cards? Follow ${name} for live breaks and fair prices ⚡ ${url}`,
  ].filter(Boolean) as string[];
  async function copy(text: string, what: string) {
    try { await navigator.clipboard.writeText(text); setCopied(what); setTimeout(() => setCopied(''), 1500); } catch { toast({ tone: 'bad', text: "Couldn't copy. Press and hold to copy instead." }); }
  }
  const clicks = data.stats.clicks30;
  return (
    <section className="card mb-4 ring-2 ring-emerald-400">
      <h2 className="text-lg font-black">🎉 Your page is live</h2>
      <a href={url} target="_blank" rel="noreferrer" className="mt-1 block break-all font-bold text-brand-700 underline dark:text-brand-300">{url}</a>
      <div className="mt-3 grid grid-cols-3 gap-2">
        <button className="btn-primary h-12 flex-col gap-0 text-xs" onClick={() => copy(url, 'link')}>{copied === 'link' ? <Check className="h-5 w-5" /> : <Copy className="h-5 w-5" />}{copied === 'link' ? 'Copied!' : 'Copy link'}</button>
        <button className="btn-soft h-12 flex-col gap-0 text-xs" onClick={() => (navigator.share ? navigator.share({ title: name, url }).catch(() => {}) : copy(url, 'link'))}><Share2 className="h-5 w-5" />Share</button>
        <a className="btn-soft h-12 flex-col gap-0 text-xs" href={url} target="_blank" rel="noreferrer"><ExternalLink className="h-5 w-5" />Open</a>
      </div>
      <p className="muted mt-2 text-sm">💡 Put this link in your Whatnot, TikTok and Instagram bios. Then everyone who finds you anywhere sees all your channels and your next show.</p>

      <div className="mt-4 grid grid-cols-3 gap-2 text-center">
        <div className="rounded-2xl bg-slate-50 p-2 dark:bg-slate-800/60"><div className="text-2xl font-black">{data.stats.views30.toLocaleString()}</div><div className="muted text-xs">visits (30 days)</div></div>
        <div className="rounded-2xl bg-slate-50 p-2 dark:bg-slate-800/60"><div className="text-2xl font-black">{clicks.reduce((a, c) => a + c.n, 0).toLocaleString()}</div><div className="muted text-xs">link taps</div></div>
        <div className="rounded-2xl bg-slate-50 p-2 dark:bg-slate-800/60"><div className="text-2xl font-black">{data.stats.referrals}</div><div className="muted text-xs">shops you brought</div></div>
      </div>
      {clicks.length > 0 && <p className="muted mt-2 text-xs">Most tapped: {clicks.slice(0, 3).map((c) => `${data.channels[c.key]?.label ?? c.key} (${c.n})`).join(' · ')}</p>}
      <p className="muted mt-1 text-xs">🎁 When someone opens their own shop from your page, you get 50 free AI credits.</p>

      <details className="mt-3">
        <summary className="cursor-pointer text-sm font-bold text-brand-700 dark:text-brand-300">QR code for shows and card shows</summary>
        {qr ? (
          <div className="mt-2 text-center">
            <img src={qr} alt={`QR code for ${url}`} className="mx-auto h-48 w-48 rounded-xl bg-white p-2" />
            <a className="btn-soft mt-2 h-11" href={qr} download={`${data.slug}-qr.png`}><Download className="h-4 w-4" /> Download</a>
            <p className="muted mt-1 text-xs">Hold it up on stream or print it for your table at card shows.</p>
          </div>
        ) : <p className="muted mt-2 text-sm">Making QR code…</p>}
      </details>
      <details className="mt-2">
        <summary className="cursor-pointer text-sm font-bold text-brand-700 dark:text-brand-300">Ready-to-post captions</summary>
        <ul className="mt-2 space-y-2">
          {captions.map((c, i) => (
            <li key={i} className="rounded-xl bg-slate-50 p-3 text-sm dark:bg-slate-800/60">
              <p>{c}</p>
              <button className="btn-ghost mt-1 h-10 text-sm" onClick={() => copy(c, `c${i}`)}>{copied === `c${i}` ? '✅ Copied' : 'Copy'}</button>
            </li>
          ))}
        </ul>
      </details>
    </section>
  );
}
