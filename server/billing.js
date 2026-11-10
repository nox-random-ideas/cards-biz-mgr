import crypto from 'node:crypto';
// AI credits: shops buy credits, every AI action spends a few, failures are refunded.
// Balances and the ledger live in the global database (billing is a platform concern);
// every query here is scoped to one shop id.

export const DEFAULT_BILLING = {
  creditCents: 1, // 1 credit = 1¢
  welcomeCredits: 100, // free credits for a new shop owner (once per person)
  referralCredits: 50, // bonus for a shop whose storefront brought in a new shop owner
  referralMonthlyCap: 10, // at most this many referral bonuses per shop per 30 days
  prices: { identify: 3, dealSearch: 2, dealPrice: 3 }, // credits per action: read a photo, search listings, read one listing's price
  packs: [
    { id: 'small', credits: 500, priceCents: 500 },
    { id: 'medium', credits: 1000, priceCents: 1000 },
    { id: 'large', credits: 2000, priceCents: 2000 },
  ],
};

export const BILLING_SCHEMA = `
CREATE TABLE IF NOT EXISTS credit_ledger (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  shop_id INTEGER NOT NULL,      -- no cascade: payment records outlive a deleted shop
  at TEXT NOT NULL DEFAULT (datetime('now')),
  delta INTEGER NOT NULL,
  balance INTEGER NOT NULL,
  kind TEXT NOT NULL,            -- welcome | purchase | grant | referral | use | refund
  feature TEXT NOT NULL DEFAULT '',
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  ref INTEGER,                   -- refund → the use it gives back; purchase → the request
  cost_micro INTEGER NOT NULL DEFAULT 0, -- what the AI provider charged us (admin only)
  note TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_ledger_shop ON credit_ledger(shop_id, id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_ledger_one_refund ON credit_ledger(ref) WHERE kind = 'refund';
CREATE TABLE IF NOT EXISTS credit_requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  shop_id INTEGER NOT NULL,      -- no cascade: payment records outlive a deleted shop
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  pack TEXT NOT NULL,
  credits INTEGER NOT NULL,
  price_cents INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending', -- pending | approved | declined | cancelled
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  decided_at TEXT,
  decided_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  note TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_requests_shop ON credit_requests(shop_id, status);
-- Who already got welcome credits, kept even if they delete their account (only a keyed hash of the email).
CREATE TABLE IF NOT EXISTS welcome_claims (email_hash TEXT PRIMARY KEY, at TEXT NOT NULL DEFAULT (datetime('now')));
`;

export class BillingError extends Error {
  constructor(message, status = 400, code = 'BILLING') { super(message); this.status = status; this.code = code; }
}

function addColumn(g, table, column, def) {
  const cols = g.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);
  if (!cols.includes(column)) g.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${def}`);
}

export function normalizeBilling(cfg = {}) {
  const out = { ...DEFAULT_BILLING, ...cfg, prices: { ...DEFAULT_BILLING.prices, ...(cfg.prices || {}) } };
  const int = (n, min) => Number.isInteger(n) && n >= min;
  if (!int(out.creditCents, 1)) out.creditCents = DEFAULT_BILLING.creditCents;
  if (!int(out.welcomeCredits, 0)) out.welcomeCredits = DEFAULT_BILLING.welcomeCredits;
  if (!int(out.referralCredits, 0)) out.referralCredits = DEFAULT_BILLING.referralCredits;
  if (!int(out.referralMonthlyCap, 0)) out.referralMonthlyCap = DEFAULT_BILLING.referralMonthlyCap;
  for (const [k, v] of Object.entries(out.prices)) if (!int(v, 1)) out.prices[k] = DEFAULT_BILLING.prices[k] ?? 1;
  const packs = Array.isArray(out.packs) ? out.packs.filter((p) => p && typeof p.id === 'string' && int(p.credits, 1) && int(p.priceCents, 0)) : [];
  out.packs = packs.length ? packs : DEFAULT_BILLING.packs;
  return out;
}

export function createBilling({ g, config, secret = '', canBuy: canBuyFn = () => true }) {
  const canBuy = () => Boolean(canBuyFn());
  const cfg = normalizeBilling(config);
  g.exec(BILLING_SCHEMA);
  addColumn(g, 'shops', 'credits', 'INTEGER NOT NULL DEFAULT 0');
  const emailHash = (email) => crypto.createHmac('sha256', `welcome:${secret}`).update(String(email).trim().toLowerCase()).digest('hex');

  const balance = (shopId) => g.prepare('SELECT credits FROM shops WHERE id = ?').get(shopId)?.credits ?? 0;
  const price = (feature) => cfg.prices[feature] ?? 1;

  /** Adds (or removes) credits and writes the ledger line. Must run inside a transaction. */
  function move(shopId, delta, fields) {
    const cur = g.prepare('SELECT credits FROM shops WHERE id = ?').get(shopId);
    if (!cur) throw new BillingError('That shop no longer exists.', 404);
    const next = cur.credits + delta;
    if (next < 0) throw new BillingError('Not enough credits.', 402, 'NO_CREDITS');
    g.prepare('UPDATE shops SET credits = ? WHERE id = ?').run(next, shopId);
    const id = Number(g.prepare(`INSERT INTO credit_ledger (shop_id, delta, balance, kind, feature, user_id, ref, cost_micro, note)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(shopId, delta, next, fields.kind, fields.feature || '', fields.userId ?? null,
      fields.ref ?? null, fields.costMicro || 0, String(fields.note || '').slice(0, 200)).lastInsertRowid);
    return { id, balance: next };
  }

  /** Takes the price of one AI action up front. Throws NO_CREDITS if the shop can't afford it. */
  function charge({ shopId, userId, feature }) {
    const credits = price(feature);
    return g.transaction(() => {
      if (balance(shopId) < credits) {
        const what = feature === 'identify' ? 'a photo needs' : 'this needs';
        throw new BillingError(`Out of AI credits (${what} ${credits}). The shop owner can get more in Settings → AI${feature === 'identify' ? ', or connect your own AI there' : ''}.`, 402, 'NO_CREDITS');
      }
      return { ...move(shopId, -credits, { kind: 'use', feature, userId }), credits };
    })();
  }

  /** Gives a charge back (once). Safe to call twice. */
  function refund(useId, note = '') {
    return g.transaction(() => {
      const use = g.prepare("SELECT * FROM credit_ledger WHERE id = ? AND kind = 'use'").get(useId);
      if (!use) return null;
      if (g.prepare("SELECT 1 FROM credit_ledger WHERE kind = 'refund' AND ref = ?").get(useId)) return null;
      if (!g.prepare('SELECT 1 FROM shops WHERE id = ?').get(use.shop_id)) return null;
      return move(use.shop_id, -use.delta, { kind: 'refund', feature: use.feature, userId: use.user_id, ref: useId, note });
    })();
  }

  /** How many "nothing found, so it's free" refunds a shop got today for these features. */
  function freeMissesToday(shopId, features) {
    return g.prepare(`SELECT COUNT(*) AS n FROM credit_ledger WHERE shop_id = ? AND kind = 'refund' AND note LIKE 'free miss:%'
      AND feature IN (${features.map(() => '?').join(',')}) AND at >= date('now')`).get(shopId, ...features).n;
  }

  /** Records what the provider charged us for a use (shown to the platform admin only). */
  function setCost(useId, costMicro) {
    g.prepare('UPDATE credit_ledger SET cost_micro = ? WHERE id = ?').run(Math.max(0, Math.round(costMicro || 0)), useId);
  }

  /** Free starter credits: once per person (by email, even after deleting and re-creating an account). */
  function welcome(shopId, userId) {
    if (!cfg.welcomeCredits) return null;
    return g.transaction(() => {
      const u = g.prepare('SELECT email FROM users WHERE id = ?').get(userId);
      if (!u) return null;
      const claimed = g.prepare('INSERT OR IGNORE INTO welcome_claims (email_hash) VALUES (?)').run(emailHash(u.email));
      if (!claimed.changes) return null;
      return move(shopId, cfg.welcomeCredits, { kind: 'welcome', userId, note: 'Welcome credits' });
    })();
  }

  /** Shops that existed before credits: give their owner's welcome credits once. */
  function welcomeExisting() {
    const shops = g.prepare(`SELECT s.id, m.user_id FROM shops s JOIN memberships m ON m.shop_id = s.id AND m.role = 'owner'
      WHERE NOT EXISTS (SELECT 1 FROM credit_ledger l WHERE l.shop_id = s.id) ORDER BY s.id`).all();
    for (const s of shops) welcome(s.id, s.user_id);
  }
  welcomeExisting();

  /** Bonus credits for bringing a new shop to the platform. */
  function referralBonus({ shopId, credits, note }) {
    return g.transaction(() => move(shopId, credits, { kind: 'referral', note }))();
  }

  function grant({ shopId, credits, adminId, note }) {
    return g.transaction(() => move(shopId, credits, { kind: 'grant', userId: adminId, note: note || (credits >= 0 ? 'Added by Card Shop HQ' : 'Removed by Card Shop HQ') }))();
  }

  function pack(id) { return cfg.packs.find((p) => p.id === id) || null; }

  function requestPack({ shopId, userId, packId }) {
    if (!canBuy()) throw new BillingError("Buying credits isn't open yet. Connect your own AI in the meantime.", 409);
    const p = pack(packId);
    if (!p) throw new BillingError('Pick one of the credit packs.');
    return g.transaction(() => {
      const open = g.prepare("SELECT id FROM credit_requests WHERE shop_id = ? AND status = 'pending'").get(shopId);
      if (open) throw new BillingError('You already have a request waiting. Cancel it first to pick a different pack.', 409);
      const id = Number(g.prepare('INSERT INTO credit_requests (shop_id, user_id, pack, credits, price_cents) VALUES (?, ?, ?, ?, ?)')
        .run(shopId, userId, p.id, p.credits, p.priceCents).lastInsertRowid);
      return g.prepare('SELECT * FROM credit_requests WHERE id = ?').get(id);
    })();
  }

  function cancelRequest({ shopId, id }) {
    const r = g.prepare("UPDATE credit_requests SET status = 'cancelled', decided_at = datetime('now') WHERE id = ? AND shop_id = ? AND status = 'pending'").run(id, shopId);
    if (!r.changes) throw new BillingError('That request was already handled.', 409);
  }

  /** Marks a request paid and adds its credits. Returns the request (for the shop's expense record). */
  function approve({ id, adminId, note }) {
    return g.transaction(() => {
      const req = g.prepare('SELECT * FROM credit_requests WHERE id = ?').get(id);
      if (!req) throw new BillingError('Request not found.', 404);
      if (req.status !== 'pending') throw new BillingError(`That request was already ${req.status}.`, 409);
      g.prepare("UPDATE credit_requests SET status = 'approved', decided_at = datetime('now'), decided_by = ?, note = ? WHERE id = ?").run(adminId, String(note || '').slice(0, 200), id);
      move(req.shop_id, req.credits, { kind: 'purchase', userId: adminId, ref: id, note: `${req.credits} credits for $${(req.price_cents / 100).toFixed(2)}` });
      return req;
    })();
  }

  function decline({ id, adminId, note }) {
    const r = g.prepare("UPDATE credit_requests SET status = 'declined', decided_at = datetime('now'), decided_by = ?, note = ? WHERE id = ? AND status = 'pending'")
      .run(adminId, String(note || '').slice(0, 200), id);
    if (!r.changes) throw new BillingError('That request was already handled.', 409);
  }

  /** What a shop sees: balance, prices, packs, its own history. No provider costs. */
  function shopView(shopId) {
    const ledger = g.prepare(`SELECT id, at, delta, balance, kind, feature, note FROM credit_ledger WHERE shop_id = ? ORDER BY id DESC LIMIT 30`).all(shopId);
    const pending = g.prepare("SELECT id, pack, credits, price_cents, created_at FROM credit_requests WHERE shop_id = ? AND status = 'pending' ORDER BY id DESC LIMIT 1").get(shopId) || null;
    const month = new Date().toISOString().slice(0, 7);
    const used = g.prepare(`SELECT COALESCE(SUM(CASE WHEN kind = 'use' THEN -delta WHEN kind = 'refund' THEN -delta ELSE 0 END), 0) AS n
      FROM credit_ledger WHERE shop_id = ? AND substr(at, 1, 7) = ?`).get(shopId, month).n;
    return { balance: balance(shopId), canBuy: canBuy(), creditCents: cfg.creditCents, prices: cfg.prices, packs: cfg.packs, ledger, pending, usedThisMonth: used };
  }

  /** The platform admin's overview. */
  function adminView() {
    const since = new Date(Date.now() - 30 * 864e5).toISOString().slice(0, 19).replace('T', ' ');
    const shops = g.prepare(`SELECT s.id, s.name, s.credits, s.created_at,
        (SELECT u.email FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.shop_id = s.id AND m.role = 'owner' LIMIT 1) AS owner_email,
        (SELECT COALESCE(SUM(-l.delta), 0) FROM credit_ledger l WHERE l.shop_id = s.id AND l.kind IN ('use','refund') AND l.at >= ?) AS used_30d,
        (SELECT COALESCE(SUM(l.cost_micro), 0) FROM credit_ledger l WHERE l.shop_id = s.id AND l.kind = 'use' AND l.at >= ?) AS cost_micro_30d,
        (SELECT COALESCE(SUM(r.price_cents), 0) FROM credit_requests r WHERE r.shop_id = s.id AND r.status = 'approved') AS paid_cents
      FROM shops s ORDER BY s.id`).all(since, since);
    const requests = g.prepare(`SELECT r.id, r.shop_id, s.name AS shop_name, r.pack, r.credits, r.price_cents, r.created_at, u.email AS requested_by
      FROM credit_requests r JOIN shops s ON s.id = r.shop_id LEFT JOIN users u ON u.id = r.user_id
      WHERE r.status = 'pending' ORDER BY r.id`).all();
    const totals = g.prepare(`SELECT
        (SELECT COALESCE(SUM(price_cents), 0) FROM credit_requests WHERE status = 'approved') AS paid_cents,
        (SELECT COALESCE(SUM(cost_micro), 0) FROM credit_ledger WHERE kind = 'use') AS cost_micro,
        (SELECT COALESCE(SUM(credits), 0) FROM shops) AS credits_out`).get();
    return { shops, requests, totals, creditCents: cfg.creditCents };
  }

  return { config: cfg, balance, price, referralBonus, freeMissesToday, emailHash, charge, refund, setCost, welcome, grant, pack, requestPack, cancelRequest, approve, decline, shopView, adminView };
}
