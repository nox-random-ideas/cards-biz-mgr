import { useEffect, useState } from 'react';
import { ChevronRight, Download, LogOut, Plus, Trash2 } from 'lucide-react';
import { Link } from 'react-router-dom';
import { api } from '../lib/api';
import { can, useApp } from '../lib/app';
import { centsToInput, money, parseMoney } from '../lib/format';
import type { Platform, Settings } from '../lib/types';
import AiSettings from '../components/AiSettings';
import { Field, MoneyInput, PageHeader, useToast } from '../components/ui';

export default function SettingsPage() {
  const { settings, reloadSettings, signOut, user, role } = useApp();
  const canSettings = can(role, 'settings');
  const { reloadMe } = useApp();
  const toast = useToast();
  const [biz, setBiz] = useState({ businessName: '', ownerName: '', currency: 'USD', startingCash: '', goal: '' });
  const [platforms, setPlatforms] = useState<Platform[]>([]);
  const [checklist, setChecklist] = useState<string[]>([]);
  const [saving, setSaving] = useState('');

  useEffect(() => {
    setBiz({
      businessName: settings.businessName, ownerName: settings.ownerName, currency: settings.currency,
      startingCash: centsToInput(settings.startingCashCents), goal: centsToInput(settings.monthlyProfitGoalCents),
    });
    setPlatforms(settings.platforms.map((p) => ({ ...p })));
    setChecklist([...settings.showChecklist]);
  }, [settings]);

  async function save(section: string, patch: Partial<Settings>) {
    setSaving(section);
    try {
      await api.put('/api/settings', patch);
      await reloadSettings();
      toast({ tone: 'good', text: 'Saved ✅' });
    } catch (e: any) { toast({ tone: 'bad', text: e.message }); } finally { setSaving(''); }
  }

  function saveBiz() {
    const startingCashCents = biz.startingCash.trim() ? parseMoney(biz.startingCash) : 0;
    const monthlyProfitGoalCents = biz.goal.trim() ? parseMoney(biz.goal) : 0;
    if (startingCashCents === null || monthlyProfitGoalCents === null || monthlyProfitGoalCents < 0) { toast({ tone: 'bad', text: 'Money amounts must be numbers.' }); return; }
    if (!biz.businessName.trim()) { toast({ tone: 'bad', text: 'Your shop needs a name.' }); return; }
    save('biz', { businessName: biz.businessName.trim(), ownerName: biz.ownerName.trim(), currency: biz.currency.trim().toUpperCase(), startingCashCents, monthlyProfitGoalCents });
    if (biz.businessName.trim() !== settings.businessName) api.post('/api/shops/current/rename', { name: biz.businessName.trim() }).then(() => reloadMe()).catch(() => {});
  }

  return (
    <div className="max-w-2xl">
      <PageHeader title="Settings" subtitle={`Signed in as ${user.email}`} />
      {user.platformAdmin && (
        <Link to="/admin" className="card mb-4 flex items-center gap-3 ring-2 ring-brand-300 transition active:scale-[.98]">
          <span className="text-2xl" aria-hidden>🛠️</span>
          <span className="flex-1"><span className="block font-black">Card Shop HQ admin</span><span className="muted block text-sm">Credit requests and every shop's credits</span></span>
          <ChevronRight className="h-5 w-5" />
        </Link>
      )}
      <AiSettings />
      {!canSettings && <p className="card mb-4 text-sm">🔒 Only the shop owner or a manager can change settings. You can still see them here.</p>}
      <fieldset disabled={!canSettings} className="contents">

      <section className="card mb-4">
        <h2 className="mb-3 text-lg font-black">Your shop</h2>
        <div className="grid gap-x-3 sm:grid-cols-2">
          <Field label="Shop name" htmlFor="s-name"><input id="s-name" className="input" value={biz.businessName} onChange={(e) => setBiz({ ...biz, businessName: e.target.value })} /></Field>
          <Field label="Your first name" htmlFor="s-owner"><input id="s-owner" className="input" value={biz.ownerName} onChange={(e) => setBiz({ ...biz, ownerName: e.target.value })} /></Field>
          <Field label="Monthly profit goal 🎯" htmlFor="s-goal"><MoneyInput id="s-goal" value={biz.goal} onChange={(v) => setBiz({ ...biz, goal: v })} /></Field>
          <Field label="Cash when you started" htmlFor="s-cash" hint="Money the business had before using this app."><MoneyInput id="s-cash" value={biz.startingCash} onChange={(v) => setBiz({ ...biz, startingCash: v })} /></Field>
          <Field label="Currency" htmlFor="s-cur" hint="3 letters, like USD, CAD, GBP, EUR, AUD"><input id="s-cur" className="input uppercase" maxLength={3} value={biz.currency} onChange={(e) => setBiz({ ...biz, currency: e.target.value })} /></Field>
        </div>
        <button className="btn-primary" onClick={saveBiz} disabled={saving === 'biz'}>Save</button>
      </section>

      <DealSettings />
      <PricingRule />

      <section className="card mb-4">
        <h2 className="text-lg font-black">Platform fees</h2>
        <p className="muted mb-3 text-sm">Used to work out fees automatically. Platforms change fees sometimes, so check their seller help pages and update here. You can also change the fee on any single sale.</p>
        <div className="space-y-3">
          {platforms.map((p, i) => (
            <div key={i} className="rounded-2xl bg-slate-50 p-3 dark:bg-slate-800/60">
              <div className="flex items-center gap-2">
                <input aria-label="Platform name" className="input h-11 flex-1 font-bold" value={p.name} onChange={(e) => setPlatforms(platforms.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} />
                {platforms.length > 1 && <button className="btn-ghost h-11 w-11 p-0" aria-label={`Remove ${p.name}`} onClick={() => setPlatforms(platforms.filter((_, j) => j !== i))}><Trash2 className="h-5 w-5" /></button>}
              </div>
              <div className="mt-2 grid grid-cols-3 gap-2 text-xs">
                <label><span className="muted font-semibold">Commission %</span><input inputMode="decimal" className="input h-10 text-sm" value={p.commissionPct} onChange={(e) => setPlatforms(platforms.map((x, j) => (j === i ? { ...x, commissionPct: e.target.value as any } : x)))} /></label>
                <label><span className="muted font-semibold">Payment %</span><input inputMode="decimal" className="input h-10 text-sm" value={p.processingPct} onChange={(e) => setPlatforms(platforms.map((x, j) => (j === i ? { ...x, processingPct: e.target.value as any } : x)))} /></label>
                <label><span className="muted font-semibold">+ per order $</span><input inputMode="decimal" className="input h-10 text-sm" value={centsToInput(p.fixedCents)} onChange={(e) => setPlatforms(platforms.map((x, j) => (j === i ? { ...x, fixedCents: parseMoney(e.target.value) ?? 0 } : x)))} /></label>
              </div>
            </div>
          ))}
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          <button className="btn-soft h-11" onClick={() => setPlatforms([...platforms, { id: `p${Date.now().toString(36)}`, name: 'New platform', commissionPct: 0, processingPct: 0, fixedCents: 0 }])}><Plus className="h-5 w-5" /> Add platform</button>
          <button className="btn-primary h-11" disabled={saving === 'fees'} onClick={() => {
            const clean = platforms.map((p) => ({ ...p, name: p.name.trim(), commissionPct: Number(p.commissionPct), processingPct: Number(p.processingPct) }));
            if (clean.some((p) => !p.name || !Number.isFinite(p.commissionPct) || !Number.isFinite(p.processingPct))) { toast({ tone: 'bad', text: 'Each platform needs a name and number percentages.' }); return; }
            save('fees', { platforms: clean });
          }}>Save fees</button>
        </div>
      </section>

      <section className="card mb-4">
        <h2 className="text-lg font-black">Show checklist</h2>
        <p className="muted mb-3 text-sm">Every new show starts with this list.</p>
        <div className="space-y-2">
          {checklist.map((c, i) => (
            <div key={i} className="flex gap-2">
              <input aria-label={`Checklist item ${i + 1}`} className="input h-11 flex-1" value={c} onChange={(e) => setChecklist(checklist.map((x, j) => (j === i ? e.target.value : x)))} />
              <button className="btn-ghost h-11 w-11 p-0" aria-label="Remove" onClick={() => setChecklist(checklist.filter((_, j) => j !== i))}><Trash2 className="h-5 w-5" /></button>
            </div>
          ))}
        </div>
        <div className="mt-3 flex gap-2">
          <button className="btn-soft h-11" onClick={() => setChecklist([...checklist, ''])}><Plus className="h-5 w-5" /> Add step</button>
          <button className="btn-primary h-11" disabled={saving === 'check'} onClick={() => save('check', { showChecklist: checklist.map((c) => c.trim()).filter(Boolean) })}>Save checklist</button>
        </div>
      </section>

      <Link to="/team" className="card mb-4 flex items-center gap-3 transition active:scale-[.98]">
        <span className="text-2xl" aria-hidden>👥</span>
        <span className="flex-1"><span className="block font-black">Team & access</span><span className="muted block text-sm">Invite family or helpers, change roles</span></span>
        <ChevronRight className="h-5 w-5" />
      </Link>

      </fieldset>
      {can(role, 'export') && <section className="card mb-4">
        <h2 className="text-lg font-black">Your data</h2>
        <p className="muted mb-3 text-sm">The server also keeps a daily backup automatically (last 14 days).</p>
        <div className="flex flex-wrap gap-2">
          <a className="btn-soft h-11 text-sm" href="/api/backup" download><Download className="h-4 w-4" /> Full backup (JSON)</a>
          <a className="btn-soft h-11 text-sm" href="/api/export/sales" download><Download className="h-4 w-4" /> Sales CSV</a>
          <a className="btn-soft h-11 text-sm" href="/api/export/expenses" download><Download className="h-4 w-4" /> Spending CSV</a>
          <a className="btn-soft h-11 text-sm" href="/api/export/inventory" download><Download className="h-4 w-4" /> Cards CSV</a>
        </div>
      </section>}

      {can(role, 'deleteShop') && <DeleteShop name={settings.businessName} />}

      <button className="btn-danger w-full" onClick={signOut}><LogOut className="h-5 w-5" /> Sign out</button>
    </div>
  );
}

/** Deal checker settings (used to judge buys and break-even prices). */
function DealSettings() {
  const toast = useToast();
  const { settings, reloadSettings } = useApp();
  const [target, setTarget] = useState(String(settings.targetProfitPct ?? 30));
  const [platform, setPlatform] = useState(settings.defaultPlatform || 'whatnot');
  useEffect(() => {
    setTarget(String(settings.targetProfitPct ?? 30));
    setPlatform(settings.defaultPlatform || 'whatnot');
  }, [settings]);
  async function save() {
    const t = Number(target);
    if (!Number.isFinite(t) || t < 0) { toast({ tone: 'bad', text: 'Numbers only, please.' }); return; }
    try { await api.put('/api/settings', { targetProfitPct: t, defaultPlatform: platform }); await reloadSettings(); toast({ tone: 'good', text: 'Saved ✅' }); } catch (e: any) { toast({ tone: 'bad', text: e.message }); }
  }
  return (
    <section className="card mb-4">
      <h2 className="mb-3 text-lg font-black">🔍 Deal checker</h2>
      <div className="grid gap-x-3 sm:grid-cols-2">
        <Field label="Profit goal on buys (%)" htmlFor="target-pct" hint="Used by the deal checker"><input id="target-pct" className="input" inputMode="decimal" value={target} onChange={(e) => setTarget(e.target.value)} /></Field>
        <Field label="Usually sell on" htmlFor="def-plat" hint="For break-even prices">
          <select id="def-plat" className="input" value={platform} onChange={(e) => setPlatform(e.target.value)}>
            {settings.platforms.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </Field>
      </div>
      <button className="btn-primary h-11" onClick={save}>Save</button>
    </section>
  );
}

function DeleteShop({ name }: { name: string }) {
  const toast = useToast();
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  async function del() {
    setBusy(true);
    try { await api.del('/api/shops/current', { confirm }); window.location.assign('/'); } catch (e: any) { toast({ tone: 'bad', text: e.message }); setBusy(false); }
  }
  return (
    <section className="card mb-4 ring-2 ring-rose-200 dark:ring-rose-900">
      <h2 className="text-lg font-black text-rose-700 dark:text-rose-300">Delete this shop</h2>
      <p className="muted mt-1 text-sm">Permanently deletes every card, sale, photo and record in <b>{name}</b> for everyone on the team, including unused AI credits. Download a backup first. This can't be undone.</p>
      <div className="mt-3 flex flex-wrap gap-2">
        <input className="input h-11 flex-1" placeholder={`Type "${name}" to confirm`} value={confirm} onChange={(e) => setConfirm(e.target.value)} aria-label="Type the shop name to confirm" />
        <button className="btn bg-rose-600 text-white" disabled={busy || confirm !== name} onClick={del}>Delete shop</button>
      </div>
    </section>
  );
}

function PricingRule() {
  const toast = useToast();
  const { settings, reloadSettings } = useApp();
  const [pct, setPct] = useState(String(settings.listPricePct ?? 100));
  const [round, setRound] = useState(settings.listRounding ?? 'exact');
  const [bulk, setBulk] = useState(centsToInput(settings.bulkValueCents ?? 5));
  const n = Number(pct);
  const example = (m: number) => {
    if (!Number.isFinite(n) || n <= 0) return '—';
    const p = Math.round((m * n) / 100);
    const v = round === 'up99' ? Math.ceil((p + 1) / 100) * 100 - 1 : round === 'whole' ? Math.max(100, Math.round(p / 100) * 100) : p;
    return money(v);
  };
  async function save() {
    if (!Number.isFinite(n) || n < 10 || n > 500) { toast({ tone: 'bad', text: 'Use a percent between 10 and 500.' }); return; }
    const b = bulk.trim() ? parseMoney(bulk) : 0;
    if (b === null || b < 0) { toast({ tone: 'bad', text: 'Bulk value must be a number.' }); return; }
    try { await api.put('/api/settings', { listPricePct: n, listRounding: round, bulkValueCents: b }); await reloadSettings(); toast({ tone: 'good', text: 'Saved ✅' }); } catch (e: any) { toast({ tone: 'bad', text: e.message }); }
  }
  return (
    <section className="card mb-4">
      <h2 className="text-lg font-black">🏷️ Prices for new cards</h2>
      <p className="muted mb-3 text-sm">When you add cards, their asking price is set from the market price automatically. You can still change any card.</p>
      <div className="flex flex-wrap items-center gap-2 text-sm font-semibold">
        <span>Set my price to</span>
        <input className="input h-10 w-20 text-center" inputMode="numeric" value={pct} onChange={(e) => setPct(e.target.value)} aria-label="Percent of market price" />
        <span>% of market, then</span>
        <select className="input h-10 w-auto" value={round} onChange={(e) => setRound(e.target.value as typeof round)} aria-label="Rounding">
          <option value="exact">keep it exact</option>
          <option value="up99">round up to .99</option>
          <option value="whole">round to whole dollars</option>
        </select>
      </div>
      <p className="muted mt-2 text-sm">Example: a $5.63 card → <b className="text-slate-900 dark:text-white">{example(563)}</b>, a $24.10 card → <b className="text-slate-900 dark:text-white">{example(2410)}</b></p>
      <div className="mt-3 flex flex-wrap items-center gap-2 text-sm font-semibold">
        <span>Bulk commons are worth about</span>
        <div className="w-24"><MoneyInput value={bulk} onChange={setBulk} ariaLabel="Bulk card value" /></div>
        <span>each</span>
      </div>
      <button className="btn-primary mt-3 h-11" onClick={save}>Save</button>
    </section>
  );
}
