export type Platform = { id: string; name: string; commissionPct: number; processingPct: number; fixedCents: number };

export type Settings = {
  businessName: string;
  ownerName: string;
  currency: string;
  startingCashCents: number;
  monthlyProfitGoalCents: number;
  platforms: Platform[];
  showChecklist: string[];
  extraEmails: string[];
  ownerEmails: string[];
  expenseCategories: string[];
};

export type Item = {
  id: number; name: string; set_name: string; card_number: string; kind: string; condition: string;
  qty: number; cost_cents: number; price_cents: number; location: string; image_url: string; notes: string;
  created_at: string; updated_at: string; sold_qty?: number;
};

export type SaleLine = { id?: number; item_id: number | null; name: string; qty: number; unit_cost_cents: number };

export type Sale = {
  id: number; date: string; platform: string; show_id: number | null; buyer: string; title: string;
  price_cents: number; shipping_charged_cents: number; fees_cents: number; shipping_cost_cents: number;
  notes: string; external_id: string; cogs_cents: number; net_cents: number; profit_cents: number;
  show_title?: string | null; items?: SaleLine[];
};

export type Expense = { id: number; date: string; category: string; amount_cents: number; vendor: string; note: string };

export type ChecklistItem = { text: string; done: boolean };
export type Show = {
  id: number; title: string; date: string; time: string; platform: string; status: 'planned' | 'done';
  checklist: ChecklistItem[]; notes: string; peak_viewers: number | null; new_followers: number | null;
  sales_count: number; gross_cents: number; net_cents: number; cogs_cents: number; profit_cents: number;
};

export type ChannelStat = { id: number; date: string; channel: string; followers: number };

export type Summary = {
  range: { from: string; to: string };
  sales: { count: number; itemTotal: number; shippingCharged: number; fees: number; shippingCost: number; gross: number; avgSale: number };
  cogs: number; expenses: Record<string, number>; expensesTotal: number; operating: number;
  moneyIn: number; moneyOut: number; profit: number; cashBalance: number;
  inventory: { items: number; units: number; cost: number; value: number };
  chart: { bucket: string; moneyIn: number; moneyOut: number; profit: number }[];
  byPlatform: { platform: string; count: number; gross: number }[];
  bestSales: Sale[];
  recent: { type: 'sale' | 'expense' | 'item'; id: number; date: string; label: string; amount_cents: number; created_at: string }[];
  nextShow: (Omit<Show, 'sales_count' | 'gross_cents' | 'net_cents' | 'cogs_cents' | 'profit_cents'>) | null;
  tips: { itemsWithoutCost: number };
};

export type User = { email: string; name: string; picture: string };

export const EXPENSE_META: Record<string, { label: string; emoji: string; hint: string }> = {
  inventory: { label: 'Bought cards', emoji: '🃏', hint: 'Cards, packs, boxes, lots' },
  supplies: { label: 'Supplies', emoji: '📦', hint: 'Sleeves, toploaders, mailers' },
  shipping: { label: 'Shipping', emoji: '🚚', hint: 'Labels, postage' },
  fees: { label: 'Fees & apps', emoji: '🧾', hint: 'Subscriptions, bank fees' },
  ads: { label: 'Promotion', emoji: '📣', hint: 'Boosts, giveaways, ads' },
  travel: { label: 'Card shows', emoji: '🚗', hint: 'Table fees, gas, travel' },
  other: { label: 'Other', emoji: '✨', hint: 'Anything else' },
};

export const KINDS: { id: string; label: string; emoji: string }[] = [
  { id: 'single', label: 'Single card', emoji: '🃏' },
  { id: 'graded', label: 'Graded slab', emoji: '🏆' },
  { id: 'sealed', label: 'Sealed', emoji: '🎁' },
  { id: 'lot', label: 'Lot / bulk', emoji: '📚' },
  { id: 'other', label: 'Other', emoji: '✨' },
];

export const CONDITIONS = ['NM', 'LP', 'MP', 'HP', 'DMG'];

export const CHANNELS: { id: string; label: string; emoji: string }[] = [
  { id: 'whatnot', label: 'Whatnot', emoji: '🟡' },
  { id: 'youtube', label: 'YouTube', emoji: '▶️' },
  { id: 'tiktok', label: 'TikTok', emoji: '🎵' },
  { id: 'instagram', label: 'Instagram', emoji: '📸' },
  { id: 'ebay', label: 'eBay', emoji: '🛒' },
  { id: 'other', label: 'Other', emoji: '✨' },
];
