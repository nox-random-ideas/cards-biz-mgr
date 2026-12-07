import express from 'express';
import { z } from 'zod';
import { getSettings } from './db.js';
import { readPhoto } from './photos.js';
import { AiError, ownResultSchema, PROMPT, CARD_SCHEMA } from './ai.js';
import { BillingError } from './billing.js';

const microToCents = (m) => Math.round((m || 0) / 10000);
const todayIso = () => new Date().toISOString().slice(0, 10);

// ---------------------------------------------------------------------------
// Bulk lots: one purchase price shared across many cards.
// ---------------------------------------------------------------------------

/**
 * Splits a lot's total cost across all of its cards (sold, packed or still on
 * the shelf), then pushes the new per-card cost everywhere it is used: the card,
 * past sales of that card, and any packs it went into. Keeps profit honest.
 */
export function allocateLot(db, lotId) {
  const lot = db.prepare('SELECT * FROM lots WHERE id = ?').get(lotId);
  if (!lot) return null;
  const items = db.prepare(`SELECT i.id, i.qty, i.market_cents, i.price_cents, i.kind, i.opened_qty,
      COALESCE((SELECT SUM(qty) FROM sale_items WHERE item_id = i.id), 0) AS sold,
      COALESCE((SELECT SUM(pi.qty * (p.qty + COALESCE((SELECT SUM(qty) FROM sale_items WHERE item_id = p.id), 0)))
        FROM pack_items pi JOIN items p ON p.id = pi.pack_id WHERE pi.item_id = i.id), 0) AS packed
    FROM items i WHERE i.lot_id = ?`).all(lotId);
  // Units ever in the lot: on the shelf, sold, put in packs, or opened (sealed product).
  const rows = items.map((i) => ({ ...i, units: i.qty + i.sold + i.packed + (i.opened_qty || 0) }));
  const totalUnits = rows.reduce((a, r) => a + r.units, 0);
  if (!rows.length || totalUnits === 0) return { lot, items: 0, allocated: 0 };

  let weightOf = () => 1;
  if (lot.method === 'value') {
    const known = rows.map((r) => r.market_cents || r.price_cents || 0).filter((v) => v > 0).sort((a, b) => a - b);
    if (known.length) {
      // Cards with no price yet count as a "typical" card from this lot.
      const median = known[Math.floor(known.length / 2)];
      weightOf = (r) => r.market_cents || r.price_cents || (r.kind === 'lot' ? 1 : median);
    }
  }
  const totalWeight = rows.reduce((a, r) => a + r.units * weightOf(r), 0);
  const setItem = db.prepare(`UPDATE items SET cost_cents = ?, updated_at = datetime('now') WHERE id = ?`);
  const setSaleCost = db.prepare('UPDATE sale_items SET unit_cost_cents = ? WHERE item_id = ?');
  const setPackLine = db.prepare('UPDATE pack_items SET unit_cost_cents = ? WHERE item_id = ?');
  // Whole cents per card, handing out leftover cents so the lot adds up exactly.
  const ideal = rows.map((r) => (totalWeight > 0 ? (lot.total_cost_cents * weightOf(r)) / totalWeight : 0));
  const units = ideal.map((v) => Math.floor(v));
  let left = lot.total_cost_cents - rows.reduce((a, r, i) => a + units[i] * r.units, 0);
  const order = rows.map((r, i) => i).filter((i) => rows[i].units > 0).sort((a, b) => (ideal[b] - units[b]) - (ideal[a] - units[a]) || rows[a].units - rows[b].units);
  for (let guard = 0; left > 0 && guard < 100000; guard++) {
    let gave = false;
    for (const i of order) {
      if (rows[i].units <= left) { units[i] += 1; left -= rows[i].units; gave = true; }
      if (left <= 0) break;
    }
    if (!gave) break; // only multi-card rows left: can't split a cent further
  }
  let allocated = 0;
  const touchedPacks = new Set();
  for (const [idx, r] of rows.entries()) {
    const unit = units[idx];
    setItem.run(unit, r.id);
    setSaleCost.run(unit, r.id);
    if (r.packed) {
      setPackLine.run(unit, r.id);
      for (const p of db.prepare('SELECT DISTINCT pack_id FROM pack_items WHERE item_id = ?').all(r.id)) touchedPacks.add(p.pack_id);
    }
    allocated += unit * r.units;
  }
  for (const packId of touchedPacks) recomputePackCost(db, packId);
  return { lot, items: rows.length, allocated };
}

function recomputePackCost(db, packId) {
  const cost = db.prepare('SELECT COALESCE(SUM(qty * unit_cost_cents), 0) AS c FROM pack_items WHERE pack_id = ?').get(packId).c;
  db.prepare(`UPDATE items SET cost_cents = ?, updated_at = datetime('now') WHERE id = ?`).run(cost, packId);
  db.prepare('UPDATE sale_items SET unit_cost_cents = ? WHERE item_id = ?').run(cost, packId);
}

// ---------------------------------------------------------------------------
// Monthly bills (subscriptions, storage, boosts...): turn into real expenses.
// ---------------------------------------------------------------------------

export function materializeRecurring(db, today = todayIso()) {
  db.exec('CREATE TABLE IF NOT EXISTS recurring_skips (recurring_id INTEGER NOT NULL, date TEXT NOT NULL, PRIMARY KEY (recurring_id, date))');
  const list = db.prepare('SELECT * FROM recurring WHERE active = 1').all();
  if (!list.length) return 0;
  const insert = db.prepare(`INSERT OR IGNORE INTO expenses (date, category, amount_cents, vendor, note, recurring_id) VALUES (?, ?, ?, ?, ?, ?)`);
  const skipped = db.prepare('SELECT 1 FROM recurring_skips WHERE recurring_id = ? AND date = ?');
  let made = 0;
  const [ty, tm] = today.split('-').map(Number);
  db.transaction(() => {
    for (const r of list) {
      let [y, m] = r.start_month.split('-').map(Number);
      let guard = 0;
      while ((y < ty || (y === ty && m <= tm)) && guard++ < 240) {
        const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
        const date = `${y}-${String(m).padStart(2, '0')}-${String(Math.min(r.day, days)).padStart(2, '0')}`;
        if (date <= today && !skipped.get(r.id, date)) made += insert.run(date, r.category, r.amount_cents, r.vendor, r.note || 'Monthly', r.id).changes;
        m += 1; if (m > 12) { m = 1; y += 1; }
      }
    }
  })();
  return made;
}

export function aiCostMicro(db, from = '0000-01-01', to = '9999-12-31') {
  return db.prepare('SELECT COALESCE(SUM(cost_micro),0) AS t FROM ai_usage WHERE date >= ? AND date <= ?').get(from, to).t;
}

// ---------------------------------------------------------------------------

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must be YYYY-MM-DD');
const cents = z.coerce.number().int().min(0).max(100_000_000);
const str = (max = 300) => z.string().trim().max(max).default('');

class UserError extends Error { constructor(m, s = 400) { super(m); this.status = s; } }

function parse(schema, body) {
  const r = schema.safeParse(body ?? {});
  if (!r.success) throw new UserError(r.error.issues[0]?.message || 'Invalid input');
  return r.data;
}

const asUserError = (e) => (e instanceof BillingError ? new UserError(e.message, e.status) : e);

export function createExtras({ db, catalog, ai, billing, shopId, photosDir, insertItem, outItem, expenseCategories }) {
  const r = express.Router();
  const h = (fn) => async (req, res, next) => {
    try { await fn(req, res); } catch (e) {
      if (e instanceof UserError || e instanceof AiError || e?.expose) return res.status(e.status || 400).json({ error: e.message });
      next(e);
    }
  };
  const idOf = (req) => {
    const n = Number(req.params.id);
    if (!Number.isInteger(n) || n <= 0) throw new UserError('Bad id');
    return n;
  };

  // ---------- Lots ----------
  const LOT_SQL = `SELECT l.*,
      (SELECT COUNT(*) FROM items i WHERE i.lot_id = l.id) AS item_count,
      (SELECT COALESCE(SUM(i.qty), 0) FROM items i WHERE i.lot_id = l.id) AS units_left,
      (SELECT COALESCE(SUM(si.qty), 0) FROM sale_items si JOIN items i ON i.id = si.item_id WHERE i.lot_id = l.id) AS units_sold,
      (SELECT COALESCE(SUM(i.qty * COALESCE(i.market_cents, i.price_cents)), 0) FROM items i WHERE i.lot_id = l.id) AS value_left_cents,
      (SELECT COALESCE(SUM(s.price_cents + s.shipping_charged_cents - s.fees_cents - s.shipping_cost_cents), 0)
        FROM sales s WHERE s.id IN (SELECT si.sale_id FROM sale_items si JOIN items i ON i.id = si.item_id WHERE i.lot_id = l.id)) AS money_in_cents
    FROM lots l`;
  const lotSchema = z.object({
    name: z.string().trim().min(1, 'Give the lot a name').max(120),
    date,
    vendor: str(120),
    total_cost_cents: cents,
    method: z.enum(['value', 'even']).default('value'),
    notes: str(2000),
  });

  r.get('/lots', h((req, res) => {
    res.json(db.prepare(`${LOT_SQL} ORDER BY l.date DESC, l.id DESC`).all());
  }));
  r.get('/lots/:id', h((req, res) => {
    const lot = db.prepare(`${LOT_SQL} WHERE l.id = ?`).get(idOf(req));
    if (!lot) throw new UserError('Lot not found', 404);
    const items = db.prepare(`SELECT i.*, COALESCE((SELECT SUM(qty) FROM sale_items WHERE item_id = i.id), 0) AS sold_qty
      FROM items i WHERE i.lot_id = ? ORDER BY COALESCE(i.market_cents, i.price_cents) DESC, i.id`).all(lot.id).map(outItem);
    res.json({ ...lot, items });
  }));
  r.post('/lots', h((req, res) => {
    const d = parse(lotSchema, req.body);
    const addExpense = req.body?.create_expense !== false && d.total_cost_cents > 0;
    const id = db.transaction(() => {
      let expenseId = null;
      if (addExpense) {
        expenseId = db.prepare(`INSERT INTO expenses (date, category, amount_cents, vendor, note) VALUES (?, 'inventory', ?, ?, ?)`)
          .run(d.date, d.total_cost_cents, d.vendor, `Bulk lot: ${d.name}`).lastInsertRowid;
      }
      return db.prepare('INSERT INTO lots (name, date, vendor, total_cost_cents, method, expense_id, notes) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .run(d.name, d.date, d.vendor, d.total_cost_cents, d.method, expenseId, d.notes).lastInsertRowid;
    })();
    res.status(201).json(db.prepare(`${LOT_SQL} WHERE l.id = ?`).get(id));
  }));
  r.put('/lots/:id', h((req, res) => {
    const d = parse(lotSchema, req.body);
    const lotId = idOf(req);
    const lot = db.prepare('SELECT * FROM lots WHERE id = ?').get(lotId);
    if (!lot) throw new UserError('Lot not found', 404);
    db.transaction(() => {
      db.prepare('UPDATE lots SET name=?, date=?, vendor=?, total_cost_cents=?, method=?, notes=? WHERE id=?')
        .run(d.name, d.date, d.vendor, d.total_cost_cents, d.method, d.notes, lotId);
      if (lot.expense_id) {
        if (d.total_cost_cents > 0) db.prepare('UPDATE expenses SET amount_cents = ?, date = ?, vendor = ? WHERE id = ?').run(d.total_cost_cents, d.date, d.vendor, lot.expense_id);
      } else if (d.total_cost_cents > 0 && req.body?.create_expense) {
        const e = db.prepare(`INSERT INTO expenses (date, category, amount_cents, vendor, note) VALUES (?, 'inventory', ?, ?, ?)`).run(d.date, d.total_cost_cents, d.vendor, `Bulk lot: ${d.name}`);
        db.prepare('UPDATE lots SET expense_id = ? WHERE id = ?').run(e.lastInsertRowid, lotId);
      }
      allocateLot(db, lotId);
    })();
    res.json(db.prepare(`${LOT_SQL} WHERE l.id = ?`).get(lotId));
  }));
  r.delete('/lots/:id', h((req, res) => {
    // Cards and the purchase expense stay; they just stop being grouped.
    const info = db.prepare('DELETE FROM lots WHERE id = ?').run(idOf(req));
    if (!info.changes) throw new UserError('Lot not found', 404);
    res.json({ ok: true });
  }));

  // Add many cards at once (e.g. from a photo scan), optionally into a lot.
  r.post('/items/bulk', h((req, res) => {
    const rows = Array.isArray(req.body?.items) ? req.body.items : null;
    if (!rows?.length) throw new UserError('Nothing to add');
    if (rows.length > 300) throw new UserError('Add 300 cards or fewer at a time');
    const lotId = req.body?.lot_id ? Number(req.body.lot_id) : null;
    if (lotId && !db.prepare('SELECT 1 FROM lots WHERE id = ?').get(lotId)) throw new UserError('That lot no longer exists');
    const ids = db.transaction(() => {
      const out = rows.map((row) => insertItem(row, lotId));
      if (lotId) allocateLot(db, lotId);
      return out;
    })();
    res.status(201).json({ added: ids.length, ids });
  }));

  // ---------- Packs (bundles made from cards on the shelf) ----------
  const packSchema = z.object({
    name: z.string().trim().min(1, 'Give the pack a name').max(200),
    price_cents: cents.default(0),
    count: z.coerce.number().int().min(1).max(500).default(1),
    notes: str(2000),
    location: str(120),
    components: z.array(z.object({ item_id: z.coerce.number().int().positive(), qty: z.coerce.number().int().min(1).max(100000) })).min(1, 'Add at least one card to the pack').max(200),
  });
  r.post('/packs', h((req, res) => {
    const d = parse(packSchema, req.body);
    const merged = new Map();
    for (const c of d.components) merged.set(c.item_id, (merged.get(c.item_id) || 0) + c.qty);
    const packId = db.transaction(() => {
      const lines = [];
      for (const [itemId, qty] of merged) {
        const it = db.prepare('SELECT id, name, qty, cost_cents, kind FROM items WHERE id = ?').get(itemId);
        if (!it) throw new UserError('One of those cards no longer exists');
        if (it.kind === 'pack') throw new UserError("Packs can't go inside other packs");
        if (it.qty < qty * d.count) throw new UserError(`Only ${it.qty} of "${it.name}" left`);
        lines.push({ ...it, use: qty });
      }
      const unitCost = lines.reduce((a, l) => a + l.use * l.cost_cents, 0);
      const pid = Number(db.prepare(`INSERT INTO items (name, kind, condition, qty, cost_cents, price_cents, location, notes) VALUES (?, 'pack', '', ?, ?, ?, ?, ?)`)
        .run(d.name, d.count, unitCost, d.price_cents, d.location, d.notes).lastInsertRowid);
      for (const l of lines) {
        db.prepare(`UPDATE items SET qty = qty - ?, updated_at = datetime('now') WHERE id = ?`).run(l.use * d.count, l.id);
        db.prepare('INSERT INTO pack_items (pack_id, item_id, name, qty, unit_cost_cents) VALUES (?, ?, ?, ?, ?)').run(pid, l.id, l.name, l.use, l.cost_cents);
      }
      return pid;
    })();
    res.status(201).json(outItem(db.prepare('SELECT * FROM items WHERE id = ?').get(packId)));
  }));
  r.post('/packs/:id/unpack', h((req, res) => {
    const pack = db.prepare('SELECT * FROM items WHERE id = ? AND kind = ?').get(idOf(req), 'pack');
    if (!pack) throw new UserError('Pack not found', 404);
    if (pack.qty === 0) throw new UserError('This pack is already sold');
    const sold = db.prepare('SELECT COUNT(*) AS n FROM sale_items WHERE item_id = ?').get(pack.id).n;
    db.transaction(() => {
      for (const c of db.prepare('SELECT item_id, qty FROM pack_items WHERE pack_id = ?').all(pack.id)) {
        if (c.item_id) db.prepare(`UPDATE items SET qty = qty + ?, updated_at = datetime('now') WHERE id = ?`).run(c.qty * pack.qty, c.item_id);
      }
      if (sold) db.prepare(`UPDATE items SET qty = 0, updated_at = datetime('now') WHERE id = ?`).run(pack.id);
      else db.prepare('DELETE FROM items WHERE id = ?').run(pack.id);
    })();
    res.json({ ok: true, restored: true });
  }));

  // ---------- Monthly bills ----------
  const recSchema = z.object({
    category: z.enum(expenseCategories).default('overhead'),
    amount_cents: cents.refine((v) => v > 0, 'Amount must be more than $0'),
    vendor: z.string().trim().min(1, 'What is it for?').max(120),
    note: str(500),
    day: z.coerce.number().int().min(1).max(28).default(1),
    start_month: z.string().regex(/^\d{4}-\d{2}$/),
    active: z.boolean().default(true),
  });
  r.get('/recurring', h((req, res) => {
    res.json(db.prepare('SELECT * FROM recurring ORDER BY active DESC, vendor').all().map((x) => ({ ...x, active: Boolean(x.active) })));
  }));
  r.post('/recurring', h((req, res) => {
    const d = parse(recSchema, req.body);
    const id = db.prepare('INSERT INTO recurring (category, amount_cents, vendor, note, day, start_month, active) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(d.category, d.amount_cents, d.vendor, d.note, d.day, d.start_month, d.active ? 1 : 0).lastInsertRowid;
    materializeRecurring(db);
    res.status(201).json(db.prepare('SELECT * FROM recurring WHERE id = ?').get(id));
  }));
  r.put('/recurring/:id', h((req, res) => {
    const d = parse(recSchema, req.body);
    const info = db.prepare('UPDATE recurring SET category=?, amount_cents=?, vendor=?, note=?, day=?, start_month=?, active=? WHERE id=?')
      .run(d.category, d.amount_cents, d.vendor, d.note, d.day, d.start_month, d.active ? 1 : 0, idOf(req));
    if (!info.changes) throw new UserError('Not found', 404);
    materializeRecurring(db);
    res.json(db.prepare('SELECT * FROM recurring WHERE id = ?').get(idOf(req)));
  }));
  r.delete('/recurring/:id', h((req, res) => {
    // Past bills stay in the books; it just stops adding new ones.
    const info = db.prepare('DELETE FROM recurring WHERE id = ?').run(idOf(req));
    if (!info.changes) throw new UserError('Not found', 404);
    res.json({ ok: true });
  }));

  // ---------- Profit & loss statement ----------
  function pnl(year) {
    materializeRecurring(db);
    const months = Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, '0')}`);
    const blank = () => ({ sales: 0, shippingIn: 0, fees: 0, shippingOut: 0, cogs: 0, opex: {}, ai: 0, inventoryBought: 0, salesCount: 0 });
    const by = Object.fromEntries(months.map((m) => [m, blank()]));
    for (const row of db.prepare(`SELECT substr(date,1,7) AS m, COUNT(*) AS n, SUM(price_cents) AS p, SUM(shipping_charged_cents) AS si, SUM(fees_cents) AS f, SUM(shipping_cost_cents) AS so
        FROM sales WHERE substr(date,1,4) = ? GROUP BY m`).all(String(year))) {
      Object.assign(by[row.m], { sales: row.p, shippingIn: row.si, fees: row.f, shippingOut: row.so, salesCount: row.n });
    }
    for (const row of db.prepare(`SELECT substr(s.date,1,7) AS m, SUM(si.qty * si.unit_cost_cents) AS c FROM sale_items si JOIN sales s ON s.id = si.sale_id
        WHERE substr(s.date,1,4) = ? GROUP BY m`).all(String(year))) by[row.m].cogs = row.c;
    for (const row of db.prepare(`SELECT substr(date,1,7) AS m, category, SUM(amount_cents) AS t FROM expenses WHERE substr(date,1,4) = ? GROUP BY m, category`).all(String(year))) {
      if (row.category === 'inventory') by[row.m].inventoryBought += row.t;
      else by[row.m].opex[row.category] = (by[row.m].opex[row.category] || 0) + row.t;
    }
    for (const row of db.prepare(`SELECT substr(date,1,7) AS m, SUM(cost_micro) AS t FROM ai_usage WHERE substr(date,1,4) = ? GROUP BY m`).all(String(year))) by[row.m].ai = microToCents(row.t);
    const finish = (x) => {
      const gross = x.sales + x.shippingIn;
      const netSales = gross - x.fees - x.shippingOut;
      const grossProfit = netSales - x.cogs;
      const opexTotal = Object.values(x.opex).reduce((a, b) => a + b, 0) + x.ai;
      const netProfit = grossProfit - opexTotal;
      return { ...x, gross, netSales, grossProfit, opexTotal, netProfit,
        grossMarginPct: gross ? Math.round((grossProfit / gross) * 1000) / 10 : null,
        netMarginPct: gross ? Math.round((netProfit / gross) * 1000) / 10 : null };
    };
    const total = blank();
    for (const m of months) {
      const x = by[m];
      for (const k of ['sales', 'shippingIn', 'fees', 'shippingOut', 'cogs', 'ai', 'inventoryBought', 'salesCount']) total[k] += x[k];
      for (const [k, v] of Object.entries(x.opex)) total.opex[k] = (total.opex[k] || 0) + v;
    }
    const categories = expenseCategories.filter((c) => c !== 'inventory' && (total.opex[c] || 0) > 0);
    return { year, months: months.map((m) => ({ month: m, ...finish(by[m]) })), total: finish(total), categories };
  }
  r.get('/pnl', h((req, res) => {
    const y = Number(req.query.year) || new Date().getFullYear();
    if (y < 2000 || y > 2100) throw new UserError('Bad year');
    res.json(pnl(y));
  }));
  r.get('/pnl.csv', h((req, res) => {
    const y = Number(req.query.year) || new Date().getFullYear();
    const p = pnl(y);
    const d = (c) => (c / 100).toFixed(2);
    const cols = [...p.months.map((m) => m.month), 'Total'];
    const all = [...p.months, p.total];
    const line = (label, fn) => [label, ...all.map(fn)].map((v) => (/[",]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : v)).join(',');
    const rows = [
      ['', ...cols].join(','),
      line('Sales', (x) => d(x.sales)),
      line('Shipping charged to buyers', (x) => d(x.shippingIn)),
      line('Gross revenue', (x) => d(x.gross)),
      line('Platform fees', (x) => d(-x.fees)),
      line('Shipping paid', (x) => d(-x.shippingOut)),
      line('Net sales', (x) => d(x.netSales)),
      line('Cost of cards sold', (x) => d(-x.cogs)),
      line('Gross profit', (x) => d(x.grossProfit)),
      ...p.categories.map((c) => line(`Expense: ${c}`, (x) => d(-(x.opex[c] || 0)))),
      line('AI tools', (x) => d(-x.ai)),
      line('Total expenses', (x) => d(-x.opexTotal)),
      line('Net profit', (x) => d(x.netProfit)),
      line('(Cards bought for inventory)', (x) => d(x.inventoryBought)),
    ];
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="profit-and-loss-${y}.csv"`);
    res.send('﻿' + rows.join('\r\n'));
  }));

  // ---------- Insights that help make more money ----------
  r.get('/insights', h((req, res) => {
    const aged = db.prepare(`SELECT id, name, set_name, qty, cost_cents, price_cents, market_cents, created_at,
        CAST(julianday('now') - julianday(created_at) AS INTEGER) AS days
      FROM items WHERE qty > 0 AND julianday('now') - julianday(created_at) > 60 ORDER BY days DESC LIMIT 20`).all();
    const topBuyers = db.prepare(`SELECT buyer, COUNT(*) AS orders, SUM(price_cents + shipping_charged_cents) AS spent, MAX(date) AS last
      FROM sales WHERE buyer != '' GROUP BY lower(buyer) ORDER BY orders DESC, spent DESC LIMIT 10`).all();
    const underpriced = db.prepare(`SELECT id, name, set_name, qty, price_cents, market_cents, cost_cents FROM items
      WHERE qty > 0 AND market_cents IS NOT NULL AND price_cents > 0 AND market_cents >= price_cents * 1.2 ORDER BY market_cents - price_cents DESC LIMIT 10`).all();
    const belowCost = db.prepare(`SELECT id, name, set_name, qty, price_cents, market_cents, cost_cents FROM items
      WHERE qty > 0 AND market_cents IS NOT NULL AND cost_cents > 0 AND market_cents < cost_cents ORDER BY cost_cents - market_cents DESC LIMIT 10`).all();
    const speed = db.prepare(`SELECT AVG(julianday(s.date) - julianday(substr(i.created_at,1,10))) AS d, COUNT(*) AS n
      FROM sale_items si JOIN sales s ON s.id = si.sale_id JOIN items i ON i.id = si.item_id`).get();
    const bestKinds = db.prepare(`SELECT i.kind, COUNT(*) AS lines, SUM(si.qty) AS units,
        SUM(s.price_cents + s.shipping_charged_cents - s.fees_cents - s.shipping_cost_cents - si.qty * si.unit_cost_cents) AS profit
      FROM sale_items si JOIN sales s ON s.id = si.sale_id JOIN items i ON i.id = si.item_id
      WHERE (SELECT COUNT(*) FROM sale_items x WHERE x.sale_id = s.id) = 1 GROUP BY i.kind ORDER BY profit DESC`).all();
    const noCost = db.prepare('SELECT COUNT(*) AS n FROM items WHERE qty > 0 AND cost_cents = 0').get().n;
    const noPrice = db.prepare("SELECT COUNT(*) AS n FROM items WHERE qty > 0 AND price_cents = 0 AND kind != 'pack'").get().n;
    res.json({ aged, topBuyers, underpriced, belowCost, avgDaysToSell: speed.n ? Math.round(speed.d) : null, bestKinds, noCost, noPrice });
  }));

  // ---------- Card database (TCGdex) ----------
  r.get('/catalog/search', h(async (req, res) => {
    const cards = await catalog.search(String(req.query.q || ''), { limit: Math.min(20, Number(req.query.limit) || 12) });
    res.json(cards);
  }));
  r.get('/catalog/card/:cid', h(async (req, res) => {
    const c = await catalog.card(req.params.cid);
    if (!c) throw new UserError('Card not found', 404);
    const stock = db.prepare('SELECT COALESCE(SUM(qty),0) AS units, COUNT(*) AS rows FROM items WHERE catalog_id = ?').get(c.id);
    const sold = db.prepare(`SELECT COUNT(*) AS n, AVG(s.price_cents) AS avg, MAX(s.date) AS last FROM sale_items si JOIN sales s ON s.id = si.sale_id
      JOIN items i ON i.id = si.item_id WHERE i.catalog_id = ? AND (SELECT COUNT(*) FROM sale_items x WHERE x.sale_id = s.id) = 1`).get(c.id);
    res.json({ ...c, mine: { inStock: stock.units, timesSold: sold.n, avgSoldCents: sold.avg ? Math.round(sold.avg) : null, lastSold: sold.last } });
  }));

  // Refresh market prices for cards on the shelf that are linked to the card database.
  r.post('/items/refresh-prices', h(async (req, res) => {
    const list = db.prepare(`SELECT id, name, catalog_id, market_cents FROM items WHERE qty > 0 AND catalog_id != '' ORDER BY market_updated IS NOT NULL, market_updated LIMIT 150`).all();
    let updated = 0; const changes = [];
    for (const it of list) {
      const c = await catalog.card(it.catalog_id).catch(() => null);
      if (!c || c.marketCents == null) continue;
      db.prepare('UPDATE items SET market_cents = ?, market_updated = ? WHERE id = ?').run(c.marketCents, new Date().toISOString(), it.id);
      updated++;
      if (it.market_cents != null && it.market_cents !== c.marketCents) changes.push({ id: it.id, name: it.name, from: it.market_cents, to: c.marketCents });
    }
    res.json({ checked: list.length, updated, changes });
  }));

  // ---------- AI ----------
  r.get('/ai/status', h((req, res) => res.json(ai.status())));
  // The instructions + answer format a person's own AI uses, so both kinds of reading give the same results.
  r.get('/ai/reader', (req, res) => res.json({ prompt: PROMPT, schema: CARD_SCHEMA }));
  r.get('/ai/usage', h((req, res) => {
    const recent = db.prepare('SELECT ts, feature, model, ok, via, credits, cost_micro, note FROM ai_usage ORDER BY id DESC LIMIT 20').all();
    const byMonth = db.prepare(`SELECT substr(date,1,7) AS month, SUM(CASE WHEN via = 'credits' THEN credits ELSE 0 END) AS credits,
        SUM(CASE WHEN via = 'own' AND feature = 'identify' THEN 1 ELSE 0 END) AS own_scans, SUM(cost_micro) AS micro
      FROM ai_usage GROUP BY month ORDER BY month DESC LIMIT 12`).all();
    res.json({ ...ai.status(), recent, byMonth });
  }));

  // Credit packs: the owner asks, Card Shop HQ confirms payment and adds the credits.
  r.post('/billing/requests', h((req, res) => {
    try { billing.requestPack({ shopId, userId: req.user.id, packId: String(req.body?.pack || '') }); } catch (e) { throw asUserError(e); }
    res.status(201).json(ai.status());
  }));
  r.delete('/billing/requests/:id', h((req, res) => {
    try { billing.cancelRequest({ shopId, id: Number(req.params.id) }); } catch (e) { throw asUserError(e); }
    res.json(ai.status());
  }));

  r.post('/ai/identify', h(async (req, res) => {
    const photo = readPhoto(photosDir, req.body?.photo);
    if (!photo) throw new UserError('Take or choose a photo first.');
    let found; let credits = 0;
    if (req.body?.own) {
      // Read in the person's browser with their own AI: we only get the card details.
      const own = ownResultSchema.safeParse(req.body.own);
      if (!own.success || !own.data.cards) throw new UserError(own.data?.error || 'Your AI did not send back any cards. Try again.');
      ai.recordOwn({ provider: own.data.provider, model: own.data.model, ok: true, cards: own.data.cards.length });
      found = own.data.cards;
    } else {
      const out = await ai.identify({ image: photo.data, mediaType: photo.mediaType, userId: req.user.id });
      found = out.cards; credits = out.credits;
    }
    // Look up each card in the card database for its stock image and prices.
    const cards = await Promise.all(found.map(async (c) => {
      let matches = [];
      try { matches = c.category === 'card' ? await catalog.match(c, { limit: 4 }) : []; } catch { matches = []; }
      return { ai: c, matches };
    }));
    res.json({ cards, credits, balance: billing.balance(shopId), photo: req.body.photo });
  }));

  return r;
}

export { getSettings };
