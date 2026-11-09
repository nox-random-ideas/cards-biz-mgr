import { createContext, useContext } from 'react';
import type { CatalogCard, Expense, Item, Sale, Settings, Show, User } from './types';

export type SalePreset = { item?: Item; showId?: number; platform?: string; date?: string };

export type Openers = {
  sale: (opts?: { edit?: Sale; preset?: SalePreset }) => void;
  buy: () => void;
  expense: (edit?: Expense) => void;
  item: (edit?: Item, preset?: { lotId?: number; card?: CatalogCard }) => void;
  show: (edit?: Show) => void;
};

export type AppState = {
  user: User;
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
