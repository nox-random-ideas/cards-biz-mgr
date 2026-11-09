import { useState } from 'react';
import { Copy, Trash2 } from 'lucide-react';
import { api, useData } from '../lib/api';
import { useApp } from '../lib/app';
import { niceDate } from '../lib/format';
import type { Role, Team } from '../lib/types';
import { DeleteButton, ErrorBox, Field, Loading, PageHeader, useToast } from '../components/ui';

export const ROLE_INFO: Record<Role, { label: string; emoji: string; can: string }> = {
  owner: { label: 'Owner', emoji: '👑', can: 'Everything, including the team, AI key and deleting the shop' },
  manager: { label: 'Manager', emoji: '🧑‍💼', can: 'Everything except the AI key and ownership. Can invite helpers & viewers.' },
  helper: { label: 'Helper', emoji: '🙋', can: 'Add cards, sales, purchases and shows. No settings, exports or team changes.' },
  viewer: { label: 'Viewer', emoji: '👀', can: 'Can look at everything but not change anything (great for a parent or accountant).' },
};

export default function TeamPage() {
  const toast = useToast();
  const { reloadMe } = useApp();
  const { data, error, reload } = useData<Team>('/api/team');
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<Role>('helper');
  const [minor, setMinor] = useState(false);
  const [guardian, setGuardian] = useState(false);
  const [busy, setBusy] = useState(false);
  const [lastLink, setLastLink] = useState<{ email: string; url: string } | null>(null);
  const [confirmFor, setConfirmFor] = useState<number | null>(null);

  if (error) return <ErrorBox text={error} onRetry={reload} />;
  if (!data) return <Loading />;
  const canManage = data.myRole === 'owner' || data.myRole === 'manager';
  const linkFor = (token: string) => `${window.location.origin}/join/${token}`;

  async function act(fn: () => Promise<unknown>, ok: string) {
    setBusy(true);
    try { await fn(); toast({ tone: 'good', text: ok }); reload(); } catch (e: any) { toast({ tone: 'bad', text: e.message }); } finally { setBusy(false); }
  }
  async function invite() {
    if (minor && data!.myRole === 'owner' && !guardian) { toast({ tone: 'bad', text: 'Tick the parent/guardian box, or untick "under 18".' }); return; }
    setBusy(true);
    try {
      const r = await api.post<{ token: string; email: string }>('/api/team/invites', { email: email.trim(), role, guardian_confirmed: minor && guardian });
      setLastLink({ email: r.email, url: linkFor(r.token) });
      setEmail(''); setMinor(false); setGuardian(false); reload();
      toast({ tone: 'good', text: 'Invite ready! Send them the link.' });
    } catch (e: any) { toast({ tone: 'bad', text: e.message }); } finally { setBusy(false); }
  }
  async function copy(text: string) {
    try { await navigator.clipboard.writeText(text); toast({ tone: 'good', text: 'Link copied 📋' }); } catch { toast({ tone: 'info', text: text }); }
  }
  const roleChoices: Role[] = data.myRole === 'owner' ? ['manager', 'helper', 'viewer'] : ['helper', 'viewer'];

  return (
    <div className="max-w-3xl">
      <PageHeader title="Team 👥" subtitle={`Who can help run ${data.shopName}`} />

      <div className="card mb-4 p-1.5">
        {data.members.map((m) => {
          const me = m.id === data.myId;
          const editable = canManage && !me && m.role !== 'owner' && (data.myRole === 'owner' || m.role !== 'manager');
          return (
            <div key={m.id} className="border-b border-slate-100 p-3 last:border-0 dark:border-slate-800">
              <div className="flex items-center gap-3">
                {m.picture ? <img src={m.picture} alt="" className="h-10 w-10 rounded-full" referrerPolicy="no-referrer" /> : <span className="flex h-10 w-10 items-center justify-center rounded-full bg-brand-100 text-lg font-black text-brand-700">{(m.name || m.email)[0]?.toUpperCase()}</span>}
                <div className="min-w-0 flex-1">
                  <div className="truncate font-bold">{m.name || m.email}{me && <span className="muted font-normal"> (you)</span>}</div>
                  <div className="muted truncate text-xs">{m.email}{m.minor ? ' · under 18' : ''}{!m.ageKnown ? ' · hasn\'t signed in yet' : ''}</div>
                </div>
                {editable ? (
                  <select aria-label={`Role for ${m.email}`} className="h-10 rounded-xl bg-slate-100 px-2 text-sm font-semibold dark:bg-slate-800" value={m.role}
                    onChange={(e) => act(() => api.put(`/api/team/members/${m.id}`, { role: e.target.value }), 'Role updated')}>
                    {(data.myRole === 'owner' ? ['manager', 'helper', 'viewer'] : ['helper', 'viewer']).map((r) => <option key={r} value={r}>{ROLE_INFO[r as Role].label}</option>)}
                  </select>
                ) : <span className="rounded-full bg-brand-100 px-3 py-1 text-xs font-bold text-brand-800 dark:bg-brand-900 dark:text-brand-200">{ROLE_INFO[m.role].emoji} {ROLE_INFO[m.role].label}</span>}
              </div>
              {m.status === 'pending_guardian' && (
                <div className="mt-2 rounded-2xl bg-amber-50 p-3 text-sm text-amber-950 dark:bg-amber-950/40 dark:text-amber-100">
                  ⏳ Under 18: waiting for a parent/guardian to confirm.
                  {data.myRole === 'owner' && (confirmFor === m.id ? (
                    <div className="mt-2">
                      <p className="mb-2">By confirming, you state that you are <b>{m.name || m.email}</b>'s parent or legal guardian, you agree to the Terms on their behalf, and you're responsible for their use of this shop.</p>
                      <div className="flex gap-2">
                        <button className="btn-primary h-10 text-sm" disabled={busy} onClick={() => act(() => api.post(`/api/team/members/${m.id}/guardian`, { confirm: true }), 'Confirmed. They can use the shop now ✅')}>I confirm</button>
                        <button className="btn-ghost h-10 text-sm" onClick={() => setConfirmFor(null)}>Cancel</button>
                      </div>
                    </div>
                  ) : <button className="ml-2 font-bold underline" onClick={() => setConfirmFor(m.id)}>I'm their parent/guardian</button>)}
                </div>
              )}
              <div className="mt-2 flex flex-wrap gap-2">
                {editable && <button className="btn-ghost h-9 text-xs" disabled={busy} onClick={() => act(() => api.del(`/api/team/members/${m.id}`), 'Removed from the team')}><Trash2 className="h-4 w-4" /> Remove</button>}
                {data.myRole === 'owner' && !me && !m.minor && m.status === 'active' && m.ageKnown && (
                  <DeleteButton label="Make owner" onDelete={() => act(() => api.post('/api/team/transfer', { user_id: m.id }).then(reloadMe), `${m.name || m.email} is now the owner`)} />
                )}
                {me && m.role !== 'owner' && <DeleteButton label="Leave this shop" onDelete={() => act(() => api.del(`/api/team/members/${m.id}`).then(reloadMe), 'You left the shop')} />}
              </div>
            </div>
          );
        })}
      </div>

      {canManage && (
        <div className="card mb-4">
          <h2 className="mb-3 text-lg font-black">Invite someone</h2>
          <Field label="Their Google email" htmlFor="inv-email"><input id="inv-email" type="email" className="input" placeholder="name@gmail.com" value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
          <Field label="What can they do?">
            <div className="grid gap-2">
              {roleChoices.map((r) => (
                <label key={r} className={`flex cursor-pointer items-start gap-3 rounded-2xl p-3 ring-1 ring-inset ${role === r ? 'bg-brand-50 ring-brand-500 dark:bg-brand-950/40' : 'ring-slate-200 dark:ring-slate-700'}`}>
                  <input type="radio" name="role" className="mt-1 accent-brand-600" checked={role === r} onChange={() => setRole(r)} />
                  <span><span className="font-bold">{ROLE_INFO[r].emoji} {ROLE_INFO[r].label}</span><span className="muted block text-xs">{ROLE_INFO[r].can}</span></span>
                </label>
              ))}
            </div>
          </Field>
          <label className="mb-2 flex cursor-pointer items-center gap-3 text-sm font-semibold">
            <input type="checkbox" className="h-5 w-5 accent-brand-600" checked={minor} onChange={(e) => { setMinor(e.target.checked); if (!e.target.checked) setGuardian(false); }} /> This person is under 18
          </label>
          {minor && (data.myRole === 'owner' ? (
            <label className="mb-3 flex cursor-pointer items-start gap-3 rounded-2xl bg-amber-50 p-3 text-sm text-amber-950 dark:bg-amber-950/40 dark:text-amber-100">
              <input type="checkbox" className="mt-0.5 h-5 w-5 shrink-0 accent-brand-600" checked={guardian} onChange={(e) => setGuardian(e.target.checked)} />
              <span>I am their parent or legal guardian. I agree to the Terms on their behalf and I'm responsible for their use of this shop.</span>
            </label>
          ) : <p className="mb-3 rounded-2xl bg-amber-50 p-3 text-sm text-amber-950">The shop owner will need to confirm they're the parent/guardian before a teen can use the shop.</p>)}
          <button className="btn-primary w-full" disabled={busy || !email.trim()} onClick={invite}>Create invite link</button>
          {lastLink && (
            <div className="anim-pop mt-3 rounded-2xl bg-emerald-50 p-3 text-sm dark:bg-emerald-950/40">
              Send this link to <b>{lastLink.email}</b>. It works only for that Google account and expires in 14 days. They'll also see the invite automatically when they sign in.
              <div className="mt-2 flex gap-2"><input readOnly className="input h-10 flex-1 text-xs" value={lastLink.url} aria-label="Invite link" onFocus={(e) => e.target.select()} /><button className="btn-soft h-10" onClick={() => copy(lastLink.url)}><Copy className="h-4 w-4" /> Copy</button></div>
            </div>
          )}
        </div>
      )}

      {canManage && data.invites.length > 0 && (
        <div className="card mb-4">
          <h2 className="mb-2 font-black">Waiting invites</h2>
          {data.invites.map((i) => (
            <div key={i.id} className="flex flex-wrap items-center gap-2 border-t border-slate-100 py-2 text-sm dark:border-slate-800">
              <span className="min-w-0 flex-1 truncate"><b>{i.email}</b> · {ROLE_INFO[i.role].label}{i.guardian_confirmed ? ' · guardian confirmed' : ''} · expires {niceDate(i.expires_at.slice(0, 10))}</span>
              <button className="btn-ghost h-9 text-xs" onClick={() => copy(linkFor(i.token))}><Copy className="h-4 w-4" /> Link</button>
              <button className="btn-ghost h-9 text-xs" onClick={() => act(() => api.del(`/api/team/invites/${i.id}`), 'Invite cancelled')}><Trash2 className="h-4 w-4" /> Cancel</button>
            </div>
          ))}
        </div>
      )}

      <div className="card text-sm">
        <h2 className="mb-2 font-black">Who can do what</h2>
        {(Object.keys(ROLE_INFO) as Role[]).map((r) => <p key={r} className="mb-1"><b>{ROLE_INFO[r].emoji} {ROLE_INFO[r].label}:</b> <span className="muted">{ROLE_INFO[r].can}</span></p>)}
      </div>
    </div>
  );
}
