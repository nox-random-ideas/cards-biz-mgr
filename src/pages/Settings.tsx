import { useEffect, useState } from 'react';
import { Download, LogOut, Plus, Trash2 } from 'lucide-react';
import { api } from '../lib/api';
import { useApp } from '../lib/app';
import { centsToInput, parseMoney } from '../lib/format';
import type { Platform, Settings } from '../lib/types';
import { Field, MoneyInput, PageHeader, useToast } from '../components/ui';

export default function SettingsPage() {
  const { settings, reloadSettings, signOut, user } = useApp();
  const toast = useToast();
  const [biz, setBiz] = useState({ businessName: '', ownerName: '', currency: 'USD', startingCash: '', goal: '' });
  const [platforms, setPlatforms] = useState<Platform[]>([]);
  const [checklist, setChecklist] = useState<string[]>([]);
  const [emails, setEmails] = useState<string[]>([]);
  const [newEmail, setNewEmail] = useState('');
  const [saving, setSaving] = useState('');

  useEffect(() => {
    setBiz({
      businessName: settings.businessName, ownerName: settings.ownerName, currency: settings.currency,
      startingCash: centsToInput(settings.startingCashCents), goal: centsToInput(settings.monthlyProfitGoalCents),
    });
    setPlatforms(settings.platforms.map((p) => ({ ...p })));
    setChecklist([...settings.showChecklist]);
    setEmails([...settings.extraEmails]);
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
  }

  return (
    <div className="max-w-2xl">
      <PageHeader title="Settings" subtitle={`Signed in as ${user.email}`} />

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

      <section className="card mb-4">
        <h2 className="text-lg font-black">Who can sign in</h2>
        <p className="muted mb-3 text-sm">People need a Google account with one of these emails.</p>
        <ul className="mb-3 space-y-1">
          {settings.ownerEmails.map((e) => <li key={e} className="flex items-center justify-between rounded-2xl bg-slate-50 px-3 py-2 text-sm dark:bg-slate-800/60"><span className="font-semibold">{e}</span><span className="muted text-xs">owner</span></li>)}
          {emails.map((e) => (
            <li key={e} className="flex items-center justify-between rounded-2xl bg-slate-50 px-3 py-1 text-sm dark:bg-slate-800/60">
              <span className="font-semibold">{e}</span>
              {e !== user.email && <button className="btn-ghost h-9 w-9 p-0" aria-label={`Remove ${e}`} onClick={() => { const next = emails.filter((x) => x !== e); setEmails(next); save('emails', { extraEmails: next }); }}><Trash2 className="h-4 w-4" /></button>}
            </li>
          ))}
        </ul>
        <form className="flex gap-2" onSubmit={(e) => {
          e.preventDefault();
          const v = newEmail.trim().toLowerCase();
          if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) { toast({ tone: 'bad', text: 'That email doesn’t look right.' }); return; }
          if (emails.includes(v) || settings.ownerEmails.includes(v)) { toast({ tone: 'info', text: 'Already on the list.' }); return; }
          const next = [...emails, v]; setEmails(next); setNewEmail(''); save('emails', { extraEmails: next });
        }}>
          <input type="email" className="input flex-1" placeholder="name@gmail.com" value={newEmail} onChange={(e) => setNewEmail(e.target.value)} aria-label="Email to add" />
          <button className="btn-primary">Add</button>
        </form>
      </section>

      <section className="card mb-4">
        <h2 className="text-lg font-black">Your data</h2>
        <p className="muted mb-3 text-sm">The server also keeps a daily backup automatically (last 14 days).</p>
        <div className="flex flex-wrap gap-2">
          <a className="btn-soft h-11 text-sm" href="/api/backup" download><Download className="h-4 w-4" /> Full backup (JSON)</a>
          <a className="btn-soft h-11 text-sm" href="/api/export/sales" download><Download className="h-4 w-4" /> Sales CSV</a>
          <a className="btn-soft h-11 text-sm" href="/api/export/expenses" download><Download className="h-4 w-4" /> Spending CSV</a>
          <a className="btn-soft h-11 text-sm" href="/api/export/inventory" download><Download className="h-4 w-4" /> Cards CSV</a>
        </div>
      </section>

      <button className="btn-danger w-full" onClick={signOut}><LogOut className="h-5 w-5" /> Sign out</button>
    </div>
  );
}
