import { createContext, useContext } from 'react';
import type { CatalogCard, Expense, Item, Me, MeUser, Role, Sale, Settings, Show } from './types';

export type SalePreset = { item?: Item; showId?: number; platform?: string; date?: string };

export type Openers = {
  sale: (opts?: { edit?: Sale; preset?: SalePreset }) => void;
  buy: () => void;
  expense: (edit?: Expense) => void;
  item: (edit?: Item, preset?: { lotId?: number; card?: CatalogCard }) => void;
  show: (edit?: Show) => void;
};

export type AppState = {
  user: MeUser;
  me: Me;
  role: Role;
  reloadMe: () => Promise<void>;
  settings: Settings;
  reloadSettings: () => Promise<void>;
  signOut: () => void;
  open: Openers;
};

export const AppCtx = createContext<AppState | null>(null);
export function useApp() {
  const v = useContext(AppCtx);
  if (!v) throw new Error('useApp outside provider');
  return v;
}

export function platformName(settings: Settings, id: string) {
  return settings.platforms.find((p) => p.id === id)?.name ?? (id ? id[0].toUpperCase() + id.slice(1) : '');
}

/** What a role may do in the UI (the server enforces the same rules). */
export function can(role: Role, what: 'edit' | 'settings' | 'export' | 'team' | 'aiKey' | 'deleteShop') {
  if (role === 'owner') return true;
  if (role === 'manager') return what !== 'aiKey' && what !== 'deleteShop';
  if (role === 'helper') return what === 'edit';
  return false;
}
