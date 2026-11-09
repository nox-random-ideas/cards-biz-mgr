import { useCallback, useEffect, useMemo, useState } from 'react';
import { BrowserRouter, NavLink, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { Home as HomeIcon, Layers, Receipt, PiggyBank, Rocket, Plus, Settings as Cog } from 'lucide-react';
import { api } from './lib/api';
import { AppCtx, type AppState, type Openers, type SalePreset } from './lib/app';
import { setCurrency } from './lib/format';
import type { CatalogCard, Expense, Item, Sale, Settings, Show, User } from './lib/types';
import { Sheet, ToastProvider } from './components/ui';
import { QUICK_ACTIONS } from './lib/quick';
import { SaleForm } from './components/SaleForm';
import { BuyForm } from './components/BuyForm';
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

const NAV = [
  { to: '/', label: 'Home', icon: HomeIcon },
  { to: '/cards', label: 'Cards', icon: Layers },
  { to: '/sales', label: 'Sales', icon: Receipt },
  { to: '/money', label: 'Money', icon: PiggyBank },
  { to: '/grow', label: 'Grow', icon: Rocket },
];

type Dialog =
  | { kind: 'sale'; edit?: Sale; preset?: SalePreset }
  | { kind: 'buy' } | { kind: 'expense'; edit?: Expense } | { kind: 'item'; edit?: Item; preset?: { lotId?: number; card?: CatalogCard } } | { kind: 'show'; edit?: Show }
  | { kind: 'quick' } | null;

export default function App() {
  const [user, setUser] = useState<User | null | undefined>(undefined);
  const [settings, setSettings] = useState<Settings | null>(null);

  const loadSettings = useCallback(async () => {
    const s = await api.get<Settings>('/api/settings');
    setCurrency(s.currency);
    setSettings(s);
  }, []);

  useEffect(() => {
    api.get<{ user: User | null }>('/api/me').then((r) => setUser(r.user ?? null)).catch(() => setUser(null));
    const out = () => setUser(null);
    window.addEventListener('cardshop:signed-out', out);
    return () => window.removeEventListener('cardshop:signed-out', out);
  }, []);
  useEffect(() => { if (user) loadSettings().catch(() => setUser(null)); }, [user, loadSettings]);

  if (user === undefined || (user && !settings)) {
    return <div className="flex min-h-dvh items-center justify-center"><div className="animate-bounce text-5xl" aria-label="Loading">🃏</div></div>;
  }
  return (
    <ToastProvider>
      {user && settings
        ? <BrowserRouter><Shell user={user} settings={settings} reloadSettings={loadSettings} onSignOut={() => { api.post('/api/auth/logout').finally(() => setUser(null)); }} /></BrowserRouter>
        : <Login onSignedIn={setUser} />}
    </ToastProvider>
  );
}

function Shell({ user, settings, reloadSettings, onSignOut }: { user: User; settings: Settings; reloadSettings: () => Promise<void>; onSignOut: () => void }) {
  const [dialog, setDialog] = useState<Dialog>(null);
  const close = useCallback(() => setDialog(null), []);
  const loc = useLocation();
  const nav = useNavigate();
  useEffect(() => { window.scrollTo(0, 0); }, [loc.pathname]);

  const open: Openers = useMemo(() => ({
    sale: (o) => setDialog({ kind: 'sale', edit: o?.edit, preset: o?.preset }),
    buy: () => setDialog({ kind: 'buy' }),
    expense: (edit) => setDialog({ kind: 'expense', edit }),
    item: (edit, preset) => setDialog({ kind: 'item', edit, preset }),
    show: (edit) => setDialog({ kind: 'show', edit }),
  }), []);

  const value: AppState = { user, settings, reloadSettings, signOut: onSignOut, open };

  return (
    <AppCtx.Provider value={value}>
      <div className="mx-auto flex min-h-dvh max-w-6xl">
        {/* Desktop sidebar */}
        <aside className="sticky top-0 hidden h-dvh w-60 shrink-0 flex-col gap-1 p-4 md:flex">
          <div className="mb-4 flex items-center gap-2 px-2">
            <img src="/icon.svg" alt="" className="h-10 w-10" />
            <div className="min-w-0"><div className="truncate font-black leading-tight">{settings.businessName}</div><div className="muted text-xs">Card Shop HQ</div></div>
          </div>
          {NAV.map((n) => (
            <NavLink key={n.to} to={n.to} end={n.to === '/'} className={({ isActive }) => `flex h-12 items-center gap-3 rounded-2xl px-4 font-bold transition ${isActive ? 'bg-brand-600 text-white' : 'text-slate-600 hover:bg-white dark:text-slate-300 dark:hover:bg-slate-900'}`}>
              <n.icon className="h-5 w-5" /> {n.label}
            </NavLink>
          ))}
          <NavLink to="/settings" className={({ isActive }) => `flex h-12 items-center gap-3 rounded-2xl px-4 font-bold transition ${isActive ? 'bg-brand-600 text-white' : 'text-slate-600 hover:bg-white dark:text-slate-300 dark:hover:bg-slate-900'}`}>
            <Cog className="h-5 w-5" /> Settings
          </NavLink>
          <button className="btn-green mt-4" onClick={() => setDialog({ kind: 'quick' })}><Plus className="h-5 w-5" /> Add</button>
        </aside>

        <main className="min-w-0 flex-1 px-4 pb-32 pt-4 md:px-8 md:pb-12 md:pt-8">
          <Routes>
            <Route path="/" element={<Home />} />
            <Route path="/cards" element={<Inventory />} />
            <Route path="/sales" element={<Sales />} />
            <Route path="/money" element={<Money />} />
            <Route path="/grow" element={<Grow />} />
            <Route path="/shows/:id" element={<ShowDetail />} />
            <Route path="/settings" element={<SettingsPage />} />
            <Route path="/scan" element={<Scan />} />
            <Route path="/lookup" element={<Lookup />} />
            <Route path="/lots" element={<LotsList />} />
            <Route path="/lots/:id" element={<LotDetail />} />
            <Route path="/packs/new" element={<PackBuilder />} />
            <Route path="/pnl" element={<PnlPage />} />
            <Route path="*" element={<Home />} />
          </Routes>
        </main>
      </div>

      {/* Phone: big + button and bottom tabs */}
      {!/^\/(scan|packs)/.test(loc.pathname) && <button onClick={() => setDialog({ kind: 'quick' })} aria-label="Add something"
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
      <BuyForm open={dialog?.kind === 'buy'} onClose={close} />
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
