import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { ChevronRight } from 'lucide-react';
import { api, dataChanged, useData } from '../lib/api';
import { platformName, useApp } from '../lib/app';
import { daysUntil, money, niceDate, parseDay, todayStr } from '../lib/format';
import { CHANNELS, type ChannelStat, type Show, type StorefrontEdit } from '../lib/types';
import { Empty, ErrorBox, Loading, PageHeader, useToast } from '../components/ui';
import { InsightsCard } from '../components/InsightsCard';

const COLORS: Record<string, string> = { whatnot: '#eab308', youtube: '#ef4444', tiktok: '#0ea5e9', instagram: '#d946ef', ebay: '#22c55e', other: '#64748b' };

export default function Grow() {
  const { open, settings } = useApp();
  const shows = useData<Show[]>('/api/shows');
  const stats = useData<ChannelStat[]>('/api/channels');

  const today = todayStr();
  const upcoming = (shows.data || []).filter((s) => s.status === 'planned').sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
  const past = (shows.data || []).filter((s) => s.status === 'done');
  const avgProfit = past.length ? Math.round(past.reduce((a, s) => a + s.profit_cents, 0) / past.length) : 0;
  const best = [...past].sort((a, b) => b.profit_cents - a.profit_cents)[0];

  return (
    <div>
      <PageHeader title="Grow" subtitle="Plan shows and watch your channels grow 🚀" />
      <StorefrontCard />

      <div className="mb-2 flex items-center justify-between">
        <h2 className="text-lg font-black">Upcoming shows</h2>
        <button className="btn-primary h-10 text-sm" onClick={() => open.show()}>+ Plan a show</button>
      </div>
      {shows.error && <ErrorBox text={shows.error} onRetry={shows.reload} />}
      {!shows.data && !shows.error && <Loading />}
      {shows.data && upcoming.length === 0 && (
        <div className="card"><Empty emoji="📅" title="No shows planned" text="Shows on a regular schedule help followers find you. Try the same day & time every week!" /></div>
      )}
      <div className="grid gap-2 sm:grid-cols-2">
        {upcoming.map((s) => {
          const d = daysUntil(s.date);
          const done = s.checklist.filter((c) => c.done).length;
          return (
            <Link key={s.id} to={`/shows/${s.id}`} className="card flex items-center gap-3 transition active:scale-[.98]">
              <span className={`flex h-14 w-14 shrink-0 flex-col items-center justify-center rounded-2xl ${d < 0 ? 'bg-slate-200 dark:bg-slate-800' : 'bg-zap-400 text-slate-900'}`}>
                <span className="text-[10px] font-bold uppercase">{parseDay(s.date).toLocaleDateString(undefined, { month: 'short' })}</span>
                <span className="text-xl font-black leading-none">{parseDay(s.date).getDate()}</span>
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate font-black">{s.title}</span>
                <span className="muted block text-sm">{niceDate(s.date)}{s.time ? ` · ${s.time}` : ''} · {platformName(settings, s.platform)}</span>
                <span className="mt-1 block h-2 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800"><span className="block h-full rounded-full bg-emerald-500" style={{ width: `${s.checklist.length ? (done / s.checklist.length) * 100 : 0}%` }} /></span>
                {d < 0 && <span className="text-xs font-semibold text-amber-600">Finished? Open it and tap “Show’s over”.</span>}
              </span>
              <ChevronRight className="h-5 w-5" />
            </Link>
          );
        })}
      </div>

      {past.length > 0 && (
        <>
          <h2 className="mb-2 mt-6 text-lg font-black">Past shows</h2>
          <div className="mb-3 grid grid-cols-2 gap-3">
            <div className="card"><div className="muted text-sm font-semibold">Average profit / show</div><div className={`text-2xl font-black ${avgProfit >= 0 ? 'pos' : 'neg'}`}>{money(avgProfit)}</div><div className="muted text-xs">{past.length} show{past.length === 1 ? '' : 's'}</div></div>
            {best && <Link to={`/shows/${best.id}`} className="card"><div className="muted text-sm font-semibold">🏆 Best show</div><div className="truncate text-lg font-black">{best.title}</div><div className="pos text-sm font-bold">{money(best.profit_cents)} profit</div></Link>}
          </div>
          <div className="card p-1.5">
            {past.slice(0, 12).map((s) => (
              <Link key={s.id} to={`/shows/${s.id}`} className="row">
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-semibold">{s.title}</span>
                  <span className="muted block text-xs">{niceDate(s.date)} · {s.sales_count} sales{s.new_followers ? ` · +${s.new_followers} followers` : ''}</span>
                </span>
                <span className="text-right">
                  <span className="block font-bold">{money(s.gross_cents)}</span>
                  <span className={`block text-xs font-bold ${s.profit_cents >= 0 ? 'pos' : 'neg'}`}>{money(s.profit_cents, { sign: true })}</span>
                </span>
              </Link>
            ))}
          </div>
        </>
      )}

      <Followers stats={stats.data} error={stats.error} reload={stats.reload} today={today} />

      <InsightsCard />

      <div className="card mt-6 bg-gradient-to-br from-zap-300/50 to-white dark:from-zap-500/10 dark:to-slate-900">
        <h2 className="mb-2 font-black">💡 Quick growth ideas</h2>
        <ul className="space-y-2 text-sm">
          <li>📆 <b>Same time every week.</b> Regular shows build regular buyers.</li>
          <li>🎁 <b>Giveaways for followers</b> bring new people in (log the card as a $0 sale).</li>
          <li>📱 <b>Post a 15-second clip</b> of your best pull on TikTok / YouTube Shorts / Instagram before each show.</li>
          <li>🙏 <b>Say thanks.</b> Shout out buyers by name on stream; they come back.</li>
          <li>📊 <b>Check your numbers here weekly.</b> Do more of what your best show did.</li>
        </ul>
      </div>
    </div>
  );
}

function Followers({ stats, error, reload, today }: { stats: ChannelStat[] | null; error: string | null; reload: () => void; today: string }) {
  const toast = useToast();
  const [channel, setChannel] = useState('whatnot');
  const [count, setCount] = useState('');
  const [saving, setSaving] = useState(false);

  const byChannel = useMemo(() => {
    const m = new Map<string, ChannelStat[]>();
    for (const s of stats || []) { if (!m.has(s.channel)) m.set(s.channel, []); m.get(s.channel)!.push(s); }
    return m;
  }, [stats]);

  const chartData = useMemo(() => {
    const dates = [...new Set((stats || []).map((s) => s.date))].sort();
    const last: Record<string, number> = {};
    return dates.map((d) => {
      for (const s of (stats || []).filter((x) => x.date === d)) last[s.channel] = s.followers;
      return { date: d, label: parseDay(d).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }), ...last };
    });
  }, [stats]);

  async function save() {
    const n = parseInt(count.replace(/\D/g, ''), 10);
    if (!Number.isFinite(n)) { toast({ tone: 'bad', text: 'Type how many followers you have.' }); return; }
    setSaving(true);
    try {
      await api.post('/api/channels', { date: today, channel, followers: n });
      dataChanged(); setCount('');
      const prev = byChannel.get(channel)?.filter((s) => s.date !== today).at(-1);
      toast({ tone: 'good', text: prev && n > prev.followers ? `+${n - prev.followers} followers! 📈` : 'Saved ✅' });
    } catch (e: any) { toast({ tone: 'bad', text: e.message }); } finally { setSaving(false); }
  }

  return (
    <>
      <h2 className="mb-2 mt-6 text-lg font-black">Followers</h2>
      {error && <ErrorBox text={error} onRetry={reload} />}
      <div className="card">
        <div className="mb-3 flex flex-wrap gap-2">
          {CHANNELS.map((c) => (
            <button key={c.id} aria-pressed={channel === c.id} className={`chip ${channel === c.id ? 'chip-on' : 'chip-off'}`} onClick={() => setChannel(c.id)}><span aria-hidden>{c.emoji}</span>{c.label}</button>
          ))}
        </div>
        <div className="flex gap-2">
          <input className="input flex-1" inputMode="numeric" placeholder={`${CHANNELS.find((c) => c.id === channel)?.label} followers today`} aria-label="Follower count"
            value={count} onChange={(e) => setCount(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') save(); }} />
          <button className="btn-primary" onClick={save} disabled={saving}>Save</button>
        </div>

        {byChannel.size > 0 && (
          <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-3">
            {[...byChannel.entries()].map(([ch, list]) => {
              const latest = list.at(-1)!;
              const monthAgo = todayStr(new Date(Date.now() - 30 * 864e5));
              const base = [...list].reverse().find((s) => s.date <= monthAgo) ?? list[0];
              const diff = latest.followers - base.followers;
              const meta = CHANNELS.find((c) => c.id === ch);
              return (
                <div key={ch} className="rounded-2xl bg-slate-50 p-3 dark:bg-slate-800/60">
                  <div className="muted text-xs font-bold">{meta?.emoji} {meta?.label ?? ch}</div>
                  <div className="text-xl font-black">{latest.followers.toLocaleString()}</div>
                  {list.length > 1 && <div className={`text-xs font-bold ${diff >= 0 ? 'pos' : 'neg'}`}>{diff >= 0 ? '+' : ''}{diff.toLocaleString()} {base.date <= monthAgo ? 'this month' : 'so far'}</div>}
                </div>
              );
            })}
          </div>
        )}

        {chartData.length > 1 ? (
          <div className="mt-4 h-56">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={chartData} margin={{ left: -8, right: 8, top: 4 }}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="currentColor" strokeOpacity={0.1} />
                <XAxis dataKey="label" tick={{ fontSize: 11, fill: 'currentColor' }} tickLine={false} axisLine={false} minTickGap={12} />
                <YAxis tick={{ fontSize: 11, fill: 'currentColor' }} tickLine={false} axisLine={false} allowDecimals={false} />
                <Tooltip contentStyle={{ borderRadius: 16, border: 'none', boxShadow: '0 8px 24px rgba(0,0,0,.15)', color: '#0f172a' }} />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                {[...byChannel.keys()].map((ch) => (
                  <Line key={ch} dataKey={ch} name={CHANNELS.find((c) => c.id === ch)?.label ?? ch} stroke={COLORS[ch] ?? '#64748b'} strokeWidth={3} dot={false} connectNulls type="monotone" />
                ))}
              </LineChart>
            </ResponsiveContainer>
          </div>
        ) : (
          <p className="muted mt-3 text-sm">Add your follower numbers once a week. After two updates you'll see a growth chart here. 📈</p>
        )}
      </div>
      {!stats && !error && <Loading />}
    </>
  );
}

/** Your shop page: the one link for every bio. */
function StorefrontCard() {
  const sf = useData<StorefrontEdit>('/api/storefront');
  const d = sf.data;
  const taps = d ? d.stats.clicks30.reduce((a, c) => a + c.n, 0) : 0;
  return (
    <Link to="/storefront" className="card mb-5 flex items-center gap-3 bg-gradient-to-br from-brand-600 to-fuchsia-500 text-white transition active:scale-[.98]">
      <span className="text-3xl" aria-hidden>🏪</span>
      <span className="min-w-0 flex-1">
        <span className="block font-black">{d?.published ? 'Your shop page' : 'Get your shop page'}</span>
        <span className="block text-sm opacity-90">{d?.published ? `${d.stats.views30} visits · ${taps} link taps in 30 days` : 'One link for your bios: channels, next live show and best cards'}</span>
      </span>
      <ChevronRight className="h-5 w-5" />
    </Link>
  );
}
