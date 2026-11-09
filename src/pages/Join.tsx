import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { api } from '../lib/api';
import { ErrorBox, Loading } from '../components/ui';

type InviteInfo = { shop_name: string; role: string; inviter_name: string | null; email: string; guardian_confirmed: boolean };

/** /join/:token for someone already signed in to a shop. (New users see invites right after sign-up.) */
export default function JoinPage({ reloadMe }: { reloadMe: () => Promise<void> }) {
  const { token = '' } = useParams();
  const nav = useNavigate();
  const [info, setInfo] = useState<InviteInfo | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    api.get<InviteInfo>(`/api/invites/${encodeURIComponent(token)}`).then(setInfo).catch((e) => {
      // Already used (e.g. just accepted it): nothing to do here.
      if (e.status === 410 && /already used/.test(e.message)) nav('/', { replace: true }); else setError(e.message);
    });
  }, [token, nav]);

  async function accept() {
    setBusy(true);
    try {
      const r = await api.post<{ status: string }>(`/api/invites/${encodeURIComponent(token)}/accept`);
      await reloadMe();
      if (r.status === 'active') window.location.assign('/'); else nav('/account');
    } catch (e: any) { setError(e.message); setBusy(false); }
  }
  if (error) return <ErrorBox text={error} />;
  if (!info) return <Loading />;
  return (
    <div className="card mx-auto max-w-md text-center">
      <div className="text-5xl" aria-hidden>📨</div>
      <h1 className="mt-2 text-2xl font-black">Join {info.shop_name}?</h1>
      <p className="muted mt-1">{info.inviter_name || 'The owner'} invited you as a <b>{info.role}</b>.</p>
      <button className="btn-primary mt-5 w-full" disabled={busy} onClick={accept}>Accept invite</button>
      <button className="btn-ghost mt-2 w-full" onClick={() => nav('/')}>Not now</button>
    </div>
  );
}
