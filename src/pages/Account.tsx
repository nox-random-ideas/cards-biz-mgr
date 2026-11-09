import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Check, Download, LogOut } from 'lucide-react';
import { api } from '../lib/api';
import { forgetOwnAi } from '../lib/ownAi';
import type { Me } from '../lib/types';
import { Field, PageHeader, useToast } from '../components/ui';
import { ROLE_INFO } from './Team';
import { LegalFooter } from './Legal';

/** Personal account: works both inside a shop and before joining one. */
export default function AccountPage({ me, reloadMe, onSignOut }: { me: Me; reloadMe: () => Promise<void> | void; onSignOut: () => void }) {
  const toast = useToast();
  const nav = useNavigate();
  const u = me.user!;
  const [name, setName] = useState(u.name);
  const [newShop, setNewShop] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);

  async function run(fn: () => Promise<unknown>, ok?: string) {
    setBusy(true);
    try { await fn(); if (ok) toast({ tone: 'good', text: ok }); await reloadMe(); } catch (e: any) { toast({ tone: 'bad', text: e.message }); } finally { setBusy(false); }
  }
  async function switchTo(id: number) {
    await run(() => api.post(`/api/shops/${id}/select`));
    window.location.assign('/');
  }
  async function deleteAccount() {
    setBusy(true);
    try {
      await api.del('/api/account', { confirm });
      await forgetOwnAi(u.id).catch(() => {}); // remove their own AI key from this device too
      window.location.assign('/');
    } catch (e: any) { toast({ tone: 'bad', text: e.message }); setBusy(false); }
  }

  return (
    <div className="max-w-2xl">
      <PageHeader title="My account" subtitle={u.email} />

      <section className="card mb-4">
        <h2 className="mb-3 text-lg font-black">Profile</h2>
        <Field label="Name" htmlFor="acc-name">
          <div className="flex gap-2"><input id="acc-name" className="input flex-1" value={name} onChange={(e) => setName(e.target.value)} />
            <button className="btn-primary" disabled={busy || !name.trim() || name === u.name} onClick={() => run(() => api.put('/api/account/name', { name: name.trim() }), 'Saved ✅')}>Save</button></div>
        </Field>
        <p className="muted text-sm">Born {u.birth_ym} · Country {u.country}{u.minor ? ' · Under 18 (a parent/guardian manages your access)' : ''}. Contact us to correct these.</p>
      </section>

      <section className="card mb-4">
        <h2 className="mb-2 text-lg font-black">My shops</h2>
        {me.memberships.length === 0 && <p className="muted text-sm">You're not in any shop yet.</p>}
        {me.memberships.map((m) => (
          <div key={m.shop_id} className="flex items-center gap-3 border-t border-slate-100 py-2 first:border-0 dark:border-slate-800">
            <span className="min-w-0 flex-1"><span className="block truncate font-bold">{m.name}</span><span className="muted text-xs">{ROLE_INFO[m.role].emoji} {ROLE_INFO[m.role].label}{m.status !== 'active' ? ' · waiting for guardian' : ''}</span></span>
            {m.shop_id === me.currentShopId ? <span className="flex items-center gap-1 text-sm font-bold text-emerald-600"><Check className="h-4 w-4" /> Open</span>
              : m.status === 'active' && <button className="btn-soft h-10 text-sm" disabled={busy} onClick={() => switchTo(m.shop_id)}>Switch</button>}
          </div>
        ))}
        {!u.minor && (
          <div className="mt-3 flex gap-2">
            <input className="input h-11 flex-1" placeholder="New shop name" value={newShop} onChange={(e) => setNewShop(e.target.value)} aria-label="New shop name" />
            <button className="btn-primary h-11" disabled={busy || !newShop.trim()} onClick={() => run(() => api.post('/api/shops', { name: newShop.trim() }), 'Shop created 🎉').then(() => window.location.assign('/'))}>Create</button>
          </div>
        )}
      </section>

      <section className="card mb-4">
        <h2 className="mb-2 text-lg font-black">Privacy &amp; data</h2>
        <p className="muted mb-3 text-sm">Under the GDPR and US state privacy laws you can access, download, correct and delete your personal data. Most of it you can do right here.</p>
        <div className="flex flex-wrap gap-2">
          <a className="btn-soft h-11 text-sm" href="/api/account/export" download><Download className="h-4 w-4" /> Download my data</a>
          <button className="btn-soft h-11 text-sm" disabled={busy} onClick={async () => { await api.post('/api/account/logout-all'); window.location.assign('/'); }}><LogOut className="h-4 w-4" /> Sign out on all devices</button>
        </div>
        <p className="muted mt-3 text-sm">Shop owners can download all of a shop's business data from <Link className="underline" to="/settings">Settings → Your data</Link>.</p>
        <div className="mt-3 text-sm">You agreed to: <Link className="underline" to="/terms">Terms of Service</Link> · <Link className="underline" to="/privacy">Privacy Policy</Link> · <Link className="underline" to="/disclaimer">Disclaimer</Link> · <Link className="underline" to="/cookies">Cookies</Link></div>
      </section>

      <section className="card mb-4 ring-2 ring-rose-200 dark:ring-rose-900">
        <h2 className="text-lg font-black text-rose-700 dark:text-rose-300">Delete my account</h2>
        <p className="muted mt-1 text-sm">This permanently deletes your account and personal data, and removes you from every shop. Shops where you're the only member are deleted too. If you own a shop other people use, make someone else the owner first (Team page). Backups are cleared within about 14 days.</p>
        <div className="mt-3 flex flex-wrap gap-2">
          <input className="input h-11 flex-1" placeholder='Type "DELETE" to confirm' value={confirm} onChange={(e) => setConfirm(e.target.value)} aria-label="Type DELETE to confirm" />
          <button className="btn bg-rose-600 text-white" disabled={busy || confirm !== 'DELETE'} onClick={deleteAccount}>Delete forever</button>
        </div>
      </section>

      <button className="btn-ghost mb-6 w-full" onClick={() => { onSignOut(); nav('/'); }}><LogOut className="h-5 w-5" /> Sign out</button>
      <LegalFooter className="muted" />
    </div>
  );
}
