import { useCallback, useEffect, useMemo, useState } from 'react';
import { BrowserRouter, NavLink, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { Home as HomeIcon, Layers, Receipt, PiggyBank, Rocket, Plus, Settings as Cog, Users, UserCircle, ChevronDown } from 'lucide-react';
import { api } from './lib/api';
import { SUPPORT_URL } from './lib/support';
import { AppCtx, type AppState, type Openers, type SalePreset } from './lib/app';
import { setCurrency } from './lib/format';
import type { AppConfig, CatalogCard, Expense, Item, Me, Sale, Settings, Show } from './lib/types';
import { Sheet, ToastProvider } from './components/ui';
import { QUICK_ACTIONS } from './lib/quick';
import { SaleForm } from './components/SaleForm';
import { ExpenseForm } from './components/ExpenseForm';
import { ItemForm } from './components/ItemForm';
import { ShowForm } from './components/ShowForm';
import Login from './pages/Login';
import Home from './pages/Home';
import Inventory from './pages/Inventory';
import Sales from './pages/Sales';
import Money from './pages/Money';
import Grow from './pages/Grow';
import ShowDetail from './pages/ShowDetail';
import SettingsPage from './pages/Settings';
import Scan from './pages/Scan';
import Lookup from './pages/Lookup';
import { LotsList, LotDetail } from './pages/Lots';
import PackBuilder from './pages/PackBuilder';
import PnlPage from './pages/Pnl';
import LegalPage from './pages/Legal';
import { Onboarding, Welcome } from './pages/Onboarding';
import TeamPage from './pages/Team';
import AccountPage from './pages/Account';
import AdminPage from './pages/Admin';
import PublicStorePage, { DiscoverPage } from './pages/PublicStore';
import StorefrontPage from './pages/Storefront';
import ConnectOpenRouter from './pages/ConnectOpenRouter';
import { loadOwnAi, OPENROUTER_CALLBACK } from './lib/ownAi';
import JoinPage from './pages/Join';

const NAV = [
  { to: '/', label: 'Home', icon: HomeIcon },
  { to: '/cards', label: 'Cards', icon: Layers },
  { to: '/sales', label: 'Sales', icon: Receipt },
  { to: '/money', label: 'Money', icon: PiggyBank },
  { to: '/grow', label: 'Grow', icon: Rocket },
];

type Dialog =
  | { kind: 'sale'; edit?: Sale; preset?: SalePreset }
  | { kind: 'expense'; edit?: Expense } | { kind: 'item'; edit?: Item; preset?: { lotId?: number; card?: CatalogCard } } | { kind: 'show'; edit?: Show }
  | { kind: 'quick' } | null;

const Spinner = () => <div className="flex min-h-dvh items-center justify-center"><div className="animate-bounce text-5xl" aria-label="Loading">🃏</div></div>;

export default function App() {
  const [config, setConfig] = useState<AppConfig | null>(null);
  const [me, setMe] = useState<Me | null>(null);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [failed, setFailed] = useState('');

  const loadMe = useCallback(async () => {
    try { setMe(await api.get<Me>('/api/me')); setFailed(''); } catch (e: any) { setFailed(e.message); }
  }, []);
  const loadSettings = useCallback(async () => {
    const s = await api.get<Settings>('/api/settings');
    setCurrency(s.currency);
    setSettings(s);
  }, []);

  useEffect(() => {
    // Came from a shop's page (/?ref=their-link)? Remember it, so that shop gets credit if you open a shop.
    const ref = new URLSearchParams(window.location.search).get('ref');
    if (ref && /^[a-z0-9-]{3,30}$/.test(ref)) { try { localStorage.setItem('cardshop-ref', JSON.stringify({ slug: ref, at: Date.now() })); } catch { /* storage blocked */ } }
    api.get<AppConfig>('/api/config').then(setConfig).catch((e) => setFailed(e.message));
    loadMe();
    // The server tells us when we're signed out or need to finish a step: re-check who we are.
    const refresh = () => { setSettings(null); loadMe(); };
    window.addEventListener('cardshop:signed-out', refresh);
    window.addEventListener('cardshop:refresh-me', refresh);
    return () => { window.removeEventListener('cardshop:signed-out', refresh); window.removeEventListener('cardshop:refresh-me', refresh); };
  }, [loadMe]);

  const ready = Boolean(me?.user && !me.user.needsProfile && !me.user.needsConsent && me.currentShopId);
  useEffect(() => {
    if (ready) loadSettings().catch(() => loadMe());
    else setSettings(null);
  }, [ready, me?.currentShopId, loadSettings, loadMe]);

  const signOut = useCallback(() => { api.post('/api/auth/logout').finally(() => { setSettings(null); loadMe(); window.history.pushState({}, '', '/'); }); }, [loadMe]);

  if (failed && !me) return <div className="flex min-h-dvh items-center justify-center p-6 text-center"><div><div className="text-5xl">😕</div><p className="mt-3 font-bold">{failed}</p><button className="btn-primary mt-4" onClick={() => window.location.reload()}>Try again</button></div></div>;
  if (!me || !config) return <Spinner />;

  return (
    <ToastProvider>
      <BrowserRouter>
        <Routes>
          {['terms', 'privacy', 'disclaimer', 'cookies'].map((d) => <Route key={d} path={`/${d}`} element={<LegalRoute doc={d} legal={config.legal} />} />)}
          <Route path="/s/:slug" element={<PublicStorePage />} />
          <Route path="/discover" element={<DiscoverPage />} />
          <Route path="*" element={
            !me.user ? <Login config={config} onSignedIn={loadMe} />
              : me.user.needsProfile || me.user.needsConsent ? <Onboarding me={me} onDone={loadMe} onSignOut={signOut} />
                : !me.currentShopId ? <NoShopRoutes me={me} reloadMe={loadMe} onSignOut={signOut} />
                  : !settings ? <Spinner />
                    : <Shell me={me} settings={settings} reloadSettings={loadSettings} reloadMe={loadMe} onSignOut={signOut} />
          } />
        </Routes>
      </BrowserRouter>
    </ToastProvider>
  );
}

function LegalRoute({ doc, legal }: { doc: string; legal: AppConfig['legal'] }) {
  return <LegalPage l={legal} doc={doc} />;
}

function NoShopRoutes({ me, reloadMe, onSignOut }: { me: Me; reloadMe: () => Promise<void>; onSignOut: () => void }) {
  return (
    <Routes>
      <Route path="/account" element={<div className="mx-auto max-w-2xl px-4 py-6"><AccountPage me={me} reloadMe={reloadMe} onSignOut={onSignOut} /></div>} />
      <Route path="*" element={<Welcome me={me} onChange={reloadMe} onSignOut={onSignOut} />} />
    </Routes>
  );
}

function Shell({ me, settings, reloadSettings, reloadMe, onSignOut }: { me: Me; settings: Settings; reloadSettings: () => Promise<void>; reloadMe: () => Promise<void>; onSignOut: () => void }) {
  const [dialog, setDialog] = useState<Dialog>(null);
  const close = useCallback(() => setDialog(null), []);
  const loc = useLocation();
  const nav = useNavigate();
  useEffect(() => { window.scrollTo(0, 0); }, [loc.pathname]);
  // This person's own AI key (if they connected one) lives only in this browser.
  useEffect(() => { if (me.user) loadOwnAi(me.user.id); }, [me.user?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const open: Openers = useMemo(() => ({
    sale: (o) => setDialog({ kind: 'sale', edit: o?.edit, preset: o?.preset }),
    buy: () => nav('/scan?source=bought'),
    expense: (edit) => setDialog({ kind: 'expense', edit }),
    item: (edit, preset) => setDialog({ kind: 'item', edit, preset }),
    show: (edit) => setDialog({ kind: 'show', edit }),
  }), [nav]);

  const role = me.role ?? 'viewer';
  const value: AppState = { user: me.user!, me, role, settings, reloadSettings, reloadMe, signOut: onSignOut, open };
  const readOnly = role === 'viewer';
  const navCls = ({ isActive }: { isActive: boolean }) => `flex h-12 items-center gap-3 rounded-2xl px-4 font-bold transition ${isActive ? 'bg-brand-600 text-white' : 'text-slate-600 hover:bg-white dark:text-slate-300 dark:hover:bg-slate-900'}`;

  return (
    <AppCtx.Provider value={value}>
      <div className="mx-auto flex min-h-dvh max-w-6xl">
        {/* Desktop sidebar */}
        <aside className="sticky top-0 hidden h-dvh w-60 shrink-0 flex-col gap-1 p-4 md:flex">
          <ShopSwitcher me={me} name={settings.businessName} />
          {NAV.map((n) => (
            <NavLink key={n.to} to={n.to} end={n.to === '/'} className={({ isActive }) => `flex h-12 items-center gap-3 rounded-2xl px-4 font-bold transition ${isActive ? 'bg-brand-600 text-white' : 'text-slate-600 hover:bg-white dark:text-slate-300 dark:hover:bg-slate-900'}`}>
              <n.icon className="h-5 w-5" /> {n.label}
            </NavLink>
          ))}
          <NavLink to="/team" className={navCls}><Users className="h-5 w-5" /> Team</NavLink>
          <NavLink to="/settings" className={navCls}><Cog className="h-5 w-5" /> Settings</NavLink>
          <NavLink to="/account" className={navCls}><UserCircle className="h-5 w-5" /> Account</NavLink>
          {!readOnly && <button className="btn-green mt-4" onClick={() => setDialog({ kind: 'quick' })}><Plus className="h-5 w-5" /> Add</button>}
          <div className="mt-auto pt-4"><LegalLinks /></div>
        </aside>

        <main className="min-w-0 flex-1 px-4 pb-32 pt-4 md:px-8 md:pb-12 md:pt-8">
          {readOnly && <div className="mb-3 rounded-2xl bg-slate-900 px-4 py-2 text-sm font-semibold text-white">👀 You have view-only access to {settings.businessName}.</div>}
          {me.invites.length > 0 && <InviteBanner me={me} reloadMe={reloadMe} />}
          <Routes>
            <Route path="/" element={<Home />} />
            <Route path="/cards" element={<Inventory />} />
            <Route path="/sales" element={<Sales />} />
            <Route path="/money" element={<Money />} />
            <Route path="/grow" element={<Grow />} />
            <Route path="/shows/:id" element={<ShowDetail />} />
            <Route path="/settings" element={<SettingsPage />} />
            <Route path="/admin" element={<AdminPage />} />
            <Route path="/storefront" element={<StorefrontPage />} />
            <Route path={OPENROUTER_CALLBACK} element={<ConnectOpenRouter />} />
            <Route path="/scan" element={<Scan />} />
            <Route path="/lookup" element={<Lookup />} />
            <Route path="/lots" element={<LotsList />} />
            <Route path="/lots/:id" element={<LotDetail />} />
            <Route path="/packs/new" element={<PackBuilder />} />
            <Route path="/pnl" element={<PnlPage />} />
            <Route path="/team" element={<TeamPage />} />
            <Route path="/account" element={<AccountPage me={me} reloadMe={reloadMe} onSignOut={onSignOut} />} />
            <Route path="/join/:token" element={<JoinPage reloadMe={reloadMe} />} />
            <Route path="*" element={<Home />} />
          </Routes>
        </main>
      </div>

      {/* Phone: big + button and bottom tabs */}
      {!readOnly && !/^\/(scan|packs)/.test(loc.pathname) && <button onClick={() => setDialog({ kind: 'quick' })} aria-label="Add something"
        className="fixed bottom-[5.2rem] right-4 z-40 flex h-16 w-16 items-center justify-center rounded-full bg-emerald-500 text-white shadow-xl shadow-emerald-600/30 transition active:scale-90 md:hidden"
        style={{ marginBottom: 'env(safe-area-inset-bottom)' }}>
        <Plus className="h-9 w-9" strokeWidth={3} />
      </button>}
      <nav className="pb-safe fixed inset-x-0 bottom-0 z-30 border-t border-slate-200 bg-white/95 backdrop-blur dark:border-slate-800 dark:bg-slate-950/95 md:hidden" aria-label="Main">
        <div className="mx-auto flex max-w-lg">
          {NAV.map((n) => (
            <NavLink key={n.to} to={n.to} end={n.to === '/'} className={({ isActive }) => `flex flex-1 flex-col items-center gap-0.5 pt-2 text-[11px] font-bold ${isActive ? 'text-brand-700 dark:text-brand-300' : 'text-slate-500'}`}>
              {({ isActive }) => (<>
                <span className={`flex h-8 w-14 items-center justify-center rounded-full ${isActive ? 'bg-brand-100 dark:bg-brand-900/60' : ''}`}><n.icon className="h-5 w-5" /></span>
                {n.label}
              </>)}
            </NavLink>
          ))}
        </div>
      </nav>

      <QuickAdd open={dialog?.kind === 'quick'} onClose={close} pick={(k) => { setDialog(null); setTimeout(() => (k === 'sale' ? open.sale() : k === 'buy' ? open.buy() : k === 'expense' ? open.expense() : k === 'item' ? open.item() : k === 'scan' ? nav('/scan') : k === 'lookup' ? nav('/lookup') : open.show()), 30); }} />
      <SaleForm open={dialog?.kind === 'sale'} onClose={close} edit={dialog?.kind === 'sale' ? dialog.edit : undefined} preset={dialog?.kind === 'sale' ? dialog.preset : undefined} />
      <ExpenseForm open={dialog?.kind === 'expense'} onClose={close} edit={dialog?.kind === 'expense' ? dialog.edit : undefined} />
      <ItemForm open={dialog?.kind === 'item'} onClose={close} edit={dialog?.kind === 'item' ? dialog.edit : undefined} preset={dialog?.kind === 'item' ? dialog.preset : undefined} />
      <ShowForm open={dialog?.kind === 'show'} onClose={close} edit={dialog?.kind === 'show' ? dialog.edit : undefined} />
    </AppCtx.Provider>
  );
}


function QuickAdd({ open, onClose, pick }: { open: boolean; onClose: () => void; pick: (k: string) => void }) {
  return (
    <Sheet open={open} onClose={onClose} title="What happened?">
      <div className="grid grid-cols-2 gap-3 pb-2">
        {QUICK_ACTIONS.map((a) => (
          <button key={a.k} onClick={() => pick(a.k)} className={`flex min-h-[7.5rem] flex-col items-start justify-between rounded-3xl p-4 text-left shadow-md transition active:scale-95 ${a.cls}`}>
            <span className="text-3xl" aria-hidden>{a.emoji}</span>
            <span><span className="block text-lg font-black leading-tight">{a.title}</span><span className="block text-sm opacity-90">{a.sub}</span></span>
          </button>
        ))}
        {[
          { k: 'item', emoji: '✍️', title: 'Add a card by hand', sub: 'Type it in yourself' },
          { k: 'lookup', emoji: '🔍', title: 'Price check', sub: 'Is it worth it? Good deal?' },
          { k: 'show', emoji: '📅', title: 'Plan a show', sub: 'Get a checklist for your next stream' },
        ].map((x) => (
          <button key={x.k} onClick={() => pick(x.k)} className="col-span-2 flex items-center gap-3 rounded-3xl bg-white p-3 text-left ring-1 ring-slate-200 transition active:scale-95 dark:bg-slate-800 dark:ring-slate-700">
            <span className="text-2xl" aria-hidden>{x.emoji}</span>
            <span><span className="block font-black">{x.title}</span><span className="muted block text-sm">{x.sub}</span></span>
          </button>
        ))}
      </div>
    </Sheet>
  );
}

function LegalLinks() {
  return (
    <div className="flex flex-wrap gap-x-3 gap-y-1 px-2 text-[11px] font-semibold text-slate-500">
      <NavLink to="/terms">Terms</NavLink><NavLink to="/privacy">Privacy</NavLink><NavLink to="/disclaimer">Disclaimer</NavLink><NavLink to="/cookies">Cookies</NavLink>
      {SUPPORT_URL && <a href={SUPPORT_URL} target="_blank" rel="noopener noreferrer">♥ Support us</a>}
    </div>
  );
}

/** Shop name in the sidebar; opens a list to switch shops when you belong to several. */
export function ShopSwitcher({ me, name }: { me: Me; name: string }) {
  const [open, setOpen] = useState(false);
  const others = me.memberships.filter((m) => m.status === 'active' && m.shop_id !== me.currentShopId);
  async function go(id: number) { await api.post(`/api/shops/${id}/select`); window.location.assign('/'); }
  return (
    <div className="relative mb-4">
      <button className="flex w-full items-center gap-2 rounded-2xl px-2 py-1 text-left hover:bg-white dark:hover:bg-slate-900" onClick={() => setOpen(!open)} aria-expanded={open} aria-label="Switch shop">
        <img src="/icon.svg" alt="" className="h-10 w-10" />
        <div className="min-w-0 flex-1"><div className="truncate font-black leading-tight">{name}</div><div className="muted text-xs">{me.role ? me.role[0].toUpperCase() + me.role.slice(1) : ''} · Card Shop HQ</div></div>
        <ChevronDown className="h-4 w-4 shrink-0" />
      </button>
      {open && (
        <div className="anim-pop absolute inset-x-0 top-full z-50 mt-1 rounded-2xl bg-white p-2 shadow-xl ring-1 ring-black/5 dark:bg-slate-900">
          {others.map((m) => <button key={m.shop_id} className="row text-sm font-semibold" onClick={() => go(m.shop_id)}>{m.name}</button>)}
          <NavLink to="/account" className="row text-sm font-bold text-brand-700 dark:text-brand-300" onClick={() => setOpen(false)}>+ New shop / manage</NavLink>
        </div>
      )}
    </div>
  );
}

function InviteBanner({ me, reloadMe }: { me: Me; reloadMe: () => Promise<void> }) {
  const i = me.invites[0];
  const [busy, setBusy] = useState(false);
  async function act(path: string) {
    setBusy(true);
    try { await api.post(`/api/invites/${i.token}/${path}`); await reloadMe(); if (path === 'accept') window.location.assign('/'); } finally { setBusy(false); }
  }
  return (
    <div className="mb-3 flex flex-wrap items-center gap-2 rounded-2xl bg-zap-300/60 p-3 text-sm font-semibold">
      <span className="flex-1">📨 {i.inviter_name || 'Someone'} invited you to <b>{i.shop_name}</b> as a {i.role}.</span>
      <button className="btn-primary h-9 text-sm" disabled={busy} onClick={() => act('accept')}>Accept</button>
      <button className="btn-ghost h-9 text-sm" disabled={busy} onClick={() => act('decline')}>Decline</button>
    </div>
  );
}
