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
  aiMonthlyBudgetCents: number;
  defaultPlatform: string;
  targetProfitPct: number;
  listPricePct: number;
  listRounding: 'exact' | 'up99' | 'whole';
  bulkValueCents: number;
  expenseCategories: string[];
};

export type Item = {
  id: number; name: string; set_name: string; card_number: string; kind: string; condition: string;
  qty: number; cost_cents: number; price_cents: number; location: string; image_url: string; notes: string;
  created_at: string; updated_at: string; sold_qty?: number;
  photos: string[]; catalog_id: string; rarity: string; market_cents: number | null; market_updated: string | null; lot_id: number | null;
  pack?: { id: number; item_id: number | null; name: string; qty: number; unit_cost_cents: number }[];
  lot?: { id: number; name: string; total_cost_cents: number; method: string } | null;
};

export type CatalogCard = {
  id: string; name: string; number: string; setId: string; setName: string; setTotal: number | null; rarity: string;
  image: string; imageSmall: string; marketCents: number | null; marketVariant: string | null;
  tcgplayer: { updated: string | null; variants: { variant: string; marketCents: number | null; lowCents: number | null; midCents: number | null; highCents: number | null; productId: number | null }[] } | null;
  cardmarket: { unit: string; updated: string | null; trendCents: number | null; avg30Cents: number | null; lowCents: number | null; trendHoloCents: number | null } | null;
  tcgplayerUrl: string | null;
  score?: number;
  mine?: { inStock: number; timesSold: number; avgSoldCents: number | null; lastSold: string | null };
};

export type AiCard = {
  name: string; set_name: string; card_number: string; category: 'card' | 'sealed' | 'other'; variant: string;
  is_graded: boolean; grading_company: string; grade: string; condition_guess: string; language: string; confidence: 'high' | 'medium' | 'low'; notes: string;
};
export type IdentifyResult = { cards: { ai: AiCard; matches: CatalogCard[] }[]; credits: number; balance: number; photo: string };

export type CreditPack = { id: string; credits: number; priceCents: number };
export type LedgerLine = { id: number; at: string; delta: number; balance: number; kind: 'welcome' | 'purchase' | 'grant' | 'use' | 'refund'; feature: string; note: string };
export type AiStatus = {
  model: string; shopAi: boolean; balance: number; canBuy: boolean; creditCents: number; prices: { identify: number; [k: string]: number };
  packs: CreditPack[]; ledger: LedgerLine[]; usedThisMonth: number;
  pending: { id: number; pack: string; credits: number; price_cents: number; created_at: string } | null;
};
export type AiUsage = AiStatus & {
  recent: { ts: string; feature: string; model: string; ok: number; via: string; credits: number; cost_micro: number; note: string }[];
  byMonth: { month: string; credits: number; own_scans: number; micro: number }[];
};
export type AdminBilling = {
  creditCents: number;
  totals: { paid_cents: number; cost_micro: number; credits_out: number };
  shops: { id: number; name: string; credits: number; created_at: string; owner_email: string | null; used_30d: number; cost_micro_30d: number; paid_cents: number }[];
  requests: { id: number; shop_id: number; shop_name: string; pack: string; credits: number; price_cents: number; created_at: string; requested_by: string | null }[];
};

export type Lot = {
  id: number; name: string; date: string; vendor: string; total_cost_cents: number; method: 'value' | 'even'; expense_id: number | null; notes: string;
  item_count: number; units_left: number; units_sold: number; value_left_cents: number; money_in_cents: number; items?: Item[];
};

export type Recurring = { id: number; category: string; amount_cents: number; vendor: string; note: string; day: number; start_month: string; active: boolean };

export type PnlMonth = {
  month: string; sales: number; shippingIn: number; fees: number; shippingOut: number; cogs: number; opex: Record<string, number>; ai: number;
  inventoryBought: number; salesCount: number; gross: number; netSales: number; grossProfit: number; opexTotal: number; netProfit: number;
  grossMarginPct: number | null; netMarginPct: number | null;
};
export type Pnl = { year: number; months: PnlMonth[]; total: PnlMonth; categories: string[] };

export type Insights = {
  aged: { id: number; name: string; set_name: string; qty: number; cost_cents: number; price_cents: number; market_cents: number | null; days: number }[];
  topBuyers: { buyer: string; orders: number; spent: number; last: string }[];
  underpriced: { id: number; name: string; set_name: string; qty: number; price_cents: number; market_cents: number; cost_cents: number }[];
  belowCost: { id: number; name: string; set_name: string; qty: number; price_cents: number; market_cents: number; cost_cents: number }[];
  avgDaysToSell: number | null; bestKinds: { kind: string; lines: number; units: number; profit: number }[]; noCost: number; noPrice: number;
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
  cogs: number; expenses: Record<string, number>; expensesTotal: number; operating: number; aiCents: number;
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
  overhead: { label: 'Bills & overhead', emoji: '🏠', hint: 'Storage, internet, phone, rent' },
  ads: { label: 'Promotion', emoji: '📣', hint: 'Boosts, giveaways, ads' },
  travel: { label: 'Card shows', emoji: '🚗', hint: 'Table fees, gas, travel' },
  other: { label: 'Other', emoji: '✨', hint: 'Anything else' },
};

export const KINDS: { id: string; label: string; emoji: string }[] = [
  { id: 'single', label: 'Single card', emoji: '🃏' },
  { id: 'graded', label: 'Graded slab', emoji: '🏆' },
  { id: 'sealed', label: 'Sealed', emoji: '🎁' },
  { id: 'lot', label: 'Lot / bulk', emoji: '📚' },
  { id: 'pack', label: 'Pack (bundle)', emoji: '🎴' },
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

export type LegalInfo = {
  appName: string; publisherName: string; contactEmail: string; jurisdiction: string; hostingRegion: string;
  termsVersion: string; privacyVersion: string;
};
export type AppConfig = { googleClientId: string; devLogin: boolean; signupMode: 'open' | 'invite'; legal: LegalInfo };
export type Role = 'owner' | 'manager' | 'helper' | 'viewer';
export type MeUser = {
  id: number; email: string; name: string; picture: string; country: string | null; birth_ym: string | null;
  age: number | null; minor: boolean; needsProfile: boolean; needsConsent: boolean; hasConsentedBefore: boolean; platformAdmin?: boolean;
};
export type Membership = { shop_id: number; role: Role; status: 'active' | 'pending_guardian'; name: string };
export type PendingInvite = { id: number; token: string; role: Role; guardian_confirmed: number; expires_at: string; shop_name: string; inviter_name: string | null; inviter_email: string | null };
export type Me = { user: MeUser | null; memberships: Membership[]; currentShopId: number | null; role: Role | null; invites: PendingInvite[] };
export type TeamMember = { id: number; email: string; name: string; picture: string; role: Role; status: string; guardian_user_id: number | null; minor: boolean; ageKnown: boolean; created_at: string };
export type Team = { shopId: number; shopName: string; myRole: Role; myId: number; members: TeamMember[];
  invites: { id: number; token: string; email: string; role: Role; guardian_confirmed: number; created_at: string; expires_at: string }[] };

export type IntakeSource = 'bought' | 'opened' | 'gift' | 'own' | 'lot';
export type IntakeRow = {
  id: number; photo: string; ai: AiCard | null; matches: CatalogCard[]; catalog_id: string; name: string; set_name: string; card_number: string;
  rarity: string; image_url: string; kind: string; condition: string; variant: string; qty: number; market_cents: number | null; price_cents: number;
  price_locked: boolean; status: 'ready' | 'check' | 'skipped'; notes: string; owned: number;
};
export type Intake = {
  id: number; status: 'open' | 'done'; source: IntakeSource; vendor: string; cost_cents: number; method: 'value' | 'even';
  sealed_item_id: number | null; sealed_qty: number; date: string; note: string; lot_id: number | null;
  sealed: { id: number; name: string; qty: number; cost_cents: number } | null; lot: { id: number; name: string; total_cost_cents: number } | null;
  rows: IntakeRow[]; added?: number[]; merged?: number[]; warning?: string; credits?: number;
};

export type StoreChannel = { label: string; handle: boolean };
export type StorefrontEdit = {
  slug: string; saved: boolean; published: boolean; listed: boolean; name: string;
  tagline: string; bio: string; avatar: string; links: Record<string, string>; featured: number[]; showPrices: boolean; tz: string;
  featuredItems: (Item & { photo: string })[];
  channels: Record<string, StoreChannel>;
  stats: { views30: number; clicks30: { key: string; n: number }[]; referrals: number };
  problems?: Record<string, string>;
};
export type PublicShopCard = { slug: string; name: string; tagline: string; avatar: string; nextShow: string | null };
export type PublicStore = {
  slug: string; name: string; tagline: string; bio: string; avatar: string; tz: string; currency: string;
  links: { key: string; label: string; url: string }[];
  live: { key: string; label: string; url: string } | null;
  shows: { title: string; date: string; time: string; where: string; url: string | null }[];
  featured: { id: number; name: string; set: string; number: string; condition: string; price: number | null; image: string }[];
  more: PublicShopCard[];
};
