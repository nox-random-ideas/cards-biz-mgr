import type { Platform } from './types';

let currency = 'USD';
export function setCurrency(c: string) { currency = c || 'USD'; }

export function money(cents: number | null | undefined, opts: { sign?: boolean; whole?: boolean } = {}) {
  const v = (cents ?? 0) / 100;
  let s: string;
  try {
    s = new Intl.NumberFormat(undefined, {
      style: 'currency', currency,
      minimumFractionDigits: opts.whole ? 0 : 2, maximumFractionDigits: opts.whole ? 0 : 2,
    }).format(Math.abs(v));
  } catch {
    s = `$${Math.abs(v).toFixed(2)}`;
  }
  if (v < 0) return `−${s}`;
  if (opts.sign && v > 0) return `+${s}`;
  return s;
}

/** "12.5" / "$12.50" / "12,50" -> 1250. Returns null when blank or not a number. */
export function parseMoney(input: string): number | null {
  const cleaned = String(input ?? '').replace(/[^\d.,-]/g, '').trim();
  if (!cleaned) return null;
  let normalized = cleaned;
  // Treat a lone comma followed by 1-2 digits as a decimal separator ("12,5").
  if (!cleaned.includes('.') && /,\d{1,2}$/.test(cleaned)) normalized = cleaned.replace(',', '.');
  normalized = normalized.replace(/,/g, '');
  const n = Number(normalized);
  if (!Number.isFinite(n)) return null;
  return Math.round(n * 100);
}

export function centsToInput(cents: number | null | undefined) {
  if (cents === null || cents === undefined) return '';
  return (cents / 100).toFixed(2).replace(/\.00$/, '');
}

export function calcFees(p: Platform | undefined, priceCents: number, shippingCents: number) {
  if (!p || priceCents <= 0) return 0;
  const commission = (priceCents * p.commissionPct) / 100;
  const processing = ((priceCents + shippingCents) * p.processingPct) / 100;
  return Math.round(commission + processing) + (p.fixedCents || 0);
}

// ---- dates (always the user's local calendar day) ----
export function todayStr(d = new Date()) {
  const z = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}`;
}
export function parseDay(s: string) {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
}
export function niceDate(s: string, withYear = false) {
  if (!s) return '';
  const d = parseDay(s);
  const today = todayStr();
  if (s === today) return 'Today';
  if (s === todayStr(new Date(Date.now() - 864e5))) return 'Yesterday';
  if (s === todayStr(new Date(Date.now() + 864e5))) return 'Tomorrow';
  const sameYear = d.getFullYear() === new Date().getFullYear();
  return d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', year: withYear || !sameYear ? 'numeric' : undefined });
}
export function daysUntil(s: string) {
  return Math.round((parseDay(s).getTime() - parseDay(todayStr()).getTime()) / 864e5);
}

export type PeriodKey = 'month' | 'lastmonth' | 'year' | 'all';
export const PERIODS: { key: PeriodKey; label: string }[] = [
  { key: 'month', label: 'This month' },
  { key: 'lastmonth', label: 'Last month' },
  { key: 'year', label: 'This year' },
  { key: 'all', label: 'All time' },
];
export function periodRange(k: PeriodKey): { from: string; to: string } {
  const now = new Date();
  const y = now.getFullYear(); const m = now.getMonth();
  if (k === 'month') return { from: todayStr(new Date(y, m, 1)), to: todayStr(new Date(y, m + 1, 0)) };
  if (k === 'lastmonth') return { from: todayStr(new Date(y, m - 1, 1)), to: todayStr(new Date(y, m, 0)) };
  if (k === 'year') return { from: `${y}-01-01`, to: `${y}-12-31` };
  return { from: '2000-01-01', to: '2100-12-31' };
}
export function monthName(d = new Date()) {
  return d.toLocaleDateString(undefined, { month: 'long' });
}

/** Lowest sale price that still covers what the card cost after platform fees. */
export function breakEven(costCents: number, p: Platform | undefined) {
  if (!p || costCents <= 0) return costCents;
  const keep = 1 - (p.commissionPct + p.processingPct) / 100;
  if (keep <= 0) return costCents;
  return Math.ceil((costCents + (p.fixedCents || 0)) / keep);
}

export const links = {
  ebaySold: (q: string) => `https://www.ebay.com/sch/i.html?_nkw=${encodeURIComponent(q)}&LH_Sold=1&LH_Complete=1`,
  ebayBuy: (q: string) => `https://www.ebay.com/sch/i.html?_nkw=${encodeURIComponent(q)}&LH_BIN=1&_sop=15`,
  tcgplayer: (q: string) => `https://www.tcgplayer.com/search/pokemon/product?q=${encodeURIComponent(q)}`,
  priceCharting: (q: string) => `https://www.pricecharting.com/search-products?q=${encodeURIComponent(q)}&type=prices`,
};

export const VARIANT_LABEL: Record<string, string> = {
  normal: 'Normal', holofoil: 'Holo', 'reverse-holofoil': 'Reverse holo', '1st-edition-holofoil': '1st Ed. holo',
  '1st-edition': '1st Edition', 'unlimited-holofoil': 'Unlimited holo', unlimited: 'Unlimited',
};
