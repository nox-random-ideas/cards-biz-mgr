import express from 'express';
import { z } from 'zod';
import { getSettings, saveSettings } from './db.js';
import { allocateLot, materializeRecurring, aiCostMicro } from './extras.js';

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must be YYYY-MM-DD');
const cents = z.coerce.number().int().min(0).max(100_000_000);
const signedCents = z.coerce.number().int().min(-100_000_000).max(100_000_000);
const str = (max = 300) => z.string().trim().max(max).default('');
const optId = z.coerce.number().int().positive().nullable().optional();

export const EXPENSE_CATEGORIES = ['inventory', 'supplies', 'shipping', 'fees', 'overhead', 'ads', 'travel', 'other'];
const ITEM_KINDS = ['single', 'graded', 'sealed', 'lot', 'other', 'pack'];

const itemSchema = z.object({
  name: z.string().trim().min(1, 'Give the card a name').max(200),
  set_name: str(120),
  card_number: str(40),
  kind: z.enum(ITEM_KINDS).default('single'),
  condition: str(40).transform((v) => v || 'NM'),
  qty: z.coerce.number().int().min(0).max(100000).default(1),
  cost_cents: cents.default(0),
  price_cents: cents.default(0),
  location: str(120),
  image_url: z.string().trim().max(1000).refine((v) => v === '' || /^https?:\/\//i.test(v), 'Image link must start with http').default(''),
  notes: str(2000),
  photos: z.array(z.string().regex(/^\/api\/photos\/[a-f0-9]{32}\.(jpg|png|webp)$/, 'Bad photo')).max(6).default([]),
  catalog_id: z.string().trim().max(60).regex(/^[A-Za-z0-9._-]*$/).default(''),
  rarity: str(60),
  market_cents: cents.nullable().optional(),
  lot_id: optId,
});

const saleLine = z.object({
  item_id: optId,
  name: str(200),
  qty: z.coerce.number().int().min(1).max(100000).default(1),
  unit_cost_cents: cents.optional(),
});

const saleSchema = z.object({
  date,
  platform: str(40).transform((v) => v || 'whatnot'),
  show_id: optId,
  buyer: str(120),
  title: str(300),
  price_cents: cents,
  shipping_charged_cents: cents.default(0),
  fees_cents: cents.default(0),
  shipping_cost_cents: cents.default(0),
  notes: str(2000),
  items: z.array(saleLine).max(200).default([]),
});

const expenseSchema = z.object({
  date,
  category: z.enum(EXPENSE_CATEGORIES).default('other'),
  amount_cents: cents.refine((v) => v > 0, 'Amount must be more than $0'),
  vendor: str(120),
  note: str(2000),
  items: z.array(itemSchema).max(500).optional(),
});

const showSchema = z.object({
  title: z.string().trim().min(1, 'Give the show a name').max(200),
  date,
  time: str(10),
  platform: str(40).transform((v) => v || 'whatnot'),
  status: z.enum(['planned', 'done']).default('planned'),
  checklist: z.array(z.object({ text: z.string().trim().max(200), done: z.boolean().default(false) })).max(50).default([]),
  notes: str(4000),
  peak_viewers: z.coerce.number().int().min(0).nullable().optional(),
  new_followers: z.coerce.number().int().min(0).nullable().optional(),
});

const channelSchema = z.object({
  date,
  channel: z.string().trim().min(1).max(40),
  followers: z.coerce.number().int().min(0).max(1_000_000_000),
});

const settingsSchema = z.object({
  businessName: z.string().trim().min(1).max(80).optional(),
  ownerName: z.string().trim().max(80).optional(),
  currency: z.string().trim().length(3).toUpperCase().optional(),
  startingCashCents: signedCents.optional(),
  monthlyProfitGoalCents: cents.optional(),
  platforms: z.array(z.object({
    id: z.string().trim().min(1).max(40).regex(/^[a-z0-9_-]+$/),
    name: z.string().trim().min(1).max(60),
    commissionPct: z.coerce.number().min(0).max(100),
    processingPct: z.coerce.number().min(0).max(100),
    fixedCents: cents,
  })).min(1).max(20).optional(),
  showChecklist: z.array(z.string().trim().min(1).max(200)).max(50).optional(),
  extraEmails: z.array(z.string().trim().toLowerCase().email()).max(50).optional(),
  aiMonthlyBudgetCents: cents.optional(),
  defaultPlatform: z.string().trim().max(40).optional(),
  targetProfitPct: z.coerce.number().min(0).max(1000).optional(),
  listPricePct: z.coerce.number().min(10).max(500).optional(),
  listRounding: z.enum(['exact', 'up99', 'whole']).optional(),
  bulkValueCents: cents.optional(),
});

function parse(schema, body, res) {
  const r = schema.safeParse(body ?? {});
  if (!r.success) {
    const issue = r.error.issues[0];
    res.status(400).json({ error: issue?.message || 'Invalid input', field: issue?.path?.join('.') });
    return null;
  }
  return r.data;
}

class UserError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}

function money(c) { return `$${(c / 100).toFixed(2)}`; }

export const outItem = (row) => {
  if (!row) return row;
  let photos = [];
  try { photos = JSON.parse(row.photos || '[]'); } catch { photos = []; }
  return { ...row, photos: Array.isArray(photos) ? photos : [] };
};

export function createApi(db) {
  const r = express.Router();

  // Wrap handlers so thrown UserErrors become friendly JSON responses.
  const h = (fn) => (req, res, next) => {
    try {
      const out = fn(req, res);
      if (out && typeof out.then === 'function') out.catch(next);
    } catch (e) {
      if (e instanceof UserError) return res.status(e.status).json({ error: e.message });
      next(e);
    }
  };
  const id = (req) => {
    const n = Number(req.params.id);
    if (!Number.isInteger(n) || n <= 0) throw new UserError('Bad id');
    return n;
  };

  // ---------- Settings ----------
  r.get('/settings', h((req, res) => {
    res.json({ ...getSettings(db), expenseCategories: EXPENSE_CATEGORIES });
  }));
  r.put('/settings', h((req, res) => {
    const data = parse(settingsSchema, req.body, res); if (!data) return;
    if (data.platforms) {
      const ids = new Set(data.platforms.map((p) => p.id));
      if (ids.size !== data.platforms.length) throw new UserError('Each platform needs a different id');
    }
    res.json({ ...saveSettings(db, data), expenseCategories: EXPENSE_CATEGORIES });
  }));

  // ---------- Inventory ----------
  r.get('/items', h((req, res) => {
    const q = String(req.query.q || '').trim().toLowerCase();
    const status = String(req.query.status || 'all');
    let sql = `SELECT i.*, COALESCE((SELECT SUM(si.qty) FROM sale_items si WHERE si.item_id = i.id), 0) AS sold_qty FROM items i WHERE 1=1`;
    const args = [];
    if (q) {
      sql += ` AND (lower(i.name) LIKE ? OR lower(i.set_name) LIKE ? OR lower(i.card_number) LIKE ? OR lower(i.location) LIKE ? OR lower(i.notes) LIKE ?)`;
      const like = `%${q}%`;
      args.push(like, like, like, like, like);
    }
    if (status === 'instock') sql += ' AND i.qty > 0';
    if (status === 'soldout') sql += ' AND i.qty = 0';
    sql += ' ORDER BY i.qty = 0, i.updated_at DESC, i.id DESC LIMIT 5000';
    res.json(db.prepare(sql).all(...args).map(outItem));
  }));
  r.get('/items/:id', h((req, res) => {
    const item = db.prepare('SELECT * FROM items WHERE id = ?').get(id(req));
    if (!item) throw new UserError('Card not found', 404);
    const sales = db.prepare(`SELECT s.id, s.date, s.platform, s.price_cents, s.title, si.qty FROM sale_items si JOIN sales s ON s.id = si.sale_id WHERE si.item_id = ? ORDER BY s.date DESC`).all(item.id);
    const pack = item.kind === 'pack' ? db.prepare('SELECT * FROM pack_items WHERE pack_id = ? ORDER BY id').all(item.id) : undefined;
    const lot = item.lot_id ? db.prepare('SELECT id, name, total_cost_cents, method FROM lots WHERE id = ?').get(item.lot_id) : null;
    res.json({ ...outItem(item), sales, pack, lot });
  }));
  const insertItemStmt = db.prepare(`INSERT INTO items (name, set_name, card_number, kind, condition, qty, cost_cents, price_cents, location, image_url, notes,
      photos, catalog_id, rarity, market_cents, market_updated, lot_id)
    VALUES (@name, @set_name, @card_number, @kind, @condition, @qty, @cost_cents, @price_cents, @location, @image_url, @notes,
      @photos, @catalog_id, @rarity, @market_cents, @market_updated, @lot_id)`);
  const itemRow = (d) => ({
    ...d, photos: JSON.stringify(d.photos || []), market_cents: d.market_cents ?? null,
    market_updated: d.market_cents != null ? new Date().toISOString() : null, lot_id: d.lot_id ?? null,
  });
  const insertItem = { run: (d) => insertItemStmt.run(itemRow(d)) };
  r.post('/items', h((req, res) => {
    const data = parse(itemSchema, req.body, res); if (!data) return;
    if (data.lot_id && !db.prepare('SELECT 1 FROM lots WHERE id = ?').get(data.lot_id)) throw new UserError('That lot no longer exists');
    const newId = db.transaction(() => {
      const info = insertItem.run(data);
      if (data.lot_id) allocateLot(db, data.lot_id);
      return info.lastInsertRowid;
    })();
    res.status(201).json(outItem(db.prepare('SELECT * FROM items WHERE id = ?').get(newId)));
  }));
  r.post('/items/import', h((req, res) => {
    const rows = Array.isArray(req.body?.rows) ? req.body.rows : null;
    if (!rows || rows.length === 0) throw new UserError('Nothing to import');
    if (rows.length > 5000) throw new UserError('Please import 5000 rows or fewer at a time');
    const clean = [];
    for (let i = 0; i < rows.length; i++) {
      const p = itemSchema.safeParse(rows[i]);
      if (!p.success) throw new UserError(`Row ${i + 1}: ${p.error.issues[0].message}`);
      clean.push(p.data);
    }
    db.transaction(() => clean.forEach((c) => insertItem.run(c)))();
    res.json({ imported: clean.length });
  }));
  r.put('/items/:id', h((req, res) => {
    const data = parse(itemSchema, req.body, res); if (!data) return;
    const prev = db.prepare('SELECT market_cents, market_updated, lot_id FROM items WHERE id = ?').get(id(req));
    if (!prev) throw new UserError('Card not found', 404);
    const row = itemRow(data);
    if (data.market_cents === undefined || data.market_cents === prev.market_cents) { row.market_cents = prev.market_cents; row.market_updated = prev.market_updated; }
    const info = db.prepare(`UPDATE items SET name=@name, set_name=@set_name, card_number=@card_number, kind=@kind, condition=@condition, qty=@qty,
      cost_cents=@cost_cents, price_cents=@price_cents, location=@location, image_url=@image_url, notes=@notes,
      photos=@photos, catalog_id=@catalog_id, rarity=@rarity, market_cents=@market_cents, market_updated=@market_updated, lot_id=@lot_id,
      updated_at=datetime('now') WHERE id=@id`)
      .run({ ...row, id: id(req) });
    if (!info.changes) throw new UserError('Card not found', 404);
    // Cards in a bulk lot share the lot's cost, so re-split it after any change.
    for (const lotId of new Set([prev.lot_id, data.lot_id].filter(Boolean))) allocateLot(db, lotId);
    res.json(outItem(db.prepare('SELECT * FROM items WHERE id = ?').get(id(req))));
  }));
  r.delete('/items/:id', h((req, res) => {
    const item = db.prepare('SELECT id, lot_id, kind, qty FROM items WHERE id = ?').get(id(req));
    if (!item) throw new UserError('Card not found', 404);
    db.transaction(() => {
      // Deleting an unsold pack puts its cards back on the shelf.
      if (item.kind === 'pack' && item.qty > 0) {
        for (const c of db.prepare('SELECT item_id, qty FROM pack_items WHERE pack_id = ?').all(item.id)) {
          if (c.item_id) db.prepare(`UPDATE items SET qty = qty + ?, updated_at = datetime('now') WHERE id = ?`).run(c.qty * item.qty, c.item_id);
        }
      }
      db.prepare('DELETE FROM items WHERE id = ?').run(item.id);
      if (item.lot_id) allocateLot(db, item.lot_id);
    })();
    res.json({ ok: true });
  }));

  // ---------- Sales ----------
  const getItem = db.prepare('SELECT id, name, qty, cost_cents FROM items WHERE id = ?');
  const changeQty = db.prepare(`UPDATE items SET qty = qty + ?, updated_at = datetime('now') WHERE id = ?`);
  const insertLine = db.prepare('INSERT INTO sale_items (sale_id, item_id, name, qty, unit_cost_cents) VALUES (?, ?, ?, ?, ?)');

  function applyLines(saleId, lines) {
    const names = [];
    for (const line of lines) {
      if (line.item_id) {
        const item = getItem.get(line.item_id);
        if (!item) throw new UserError('One of the cards in this sale no longer exists');
        if (item.qty < line.qty) throw new UserError(`Only ${item.qty} of "${item.name}" left in stock`);
        changeQty.run(-line.qty, item.id);
        insertLine.run(saleId, item.id, item.name, line.qty, item.cost_cents);
        names.push(line.qty > 1 ? `${line.qty}× ${item.name}` : item.name);
      } else {
        const name = line.name || 'Item';
        insertLine.run(saleId, null, name, line.qty, line.unit_cost_cents ?? 0);
        names.push(line.qty > 1 ? `${line.qty}× ${name}` : name);
      }
    }
    return names.join(', ');
  }

  function restoreLines(saleId) {
    const lines = db.prepare('SELECT item_id, qty FROM sale_items WHERE sale_id = ?').all(saleId);
    for (const l of lines) if (l.item_id) changeQty.run(l.qty, l.item_id);
    db.prepare('DELETE FROM sale_items WHERE sale_id = ?').run(saleId);
  }

  function checkShow(showId) {
    if (showId && !db.prepare('SELECT 1 FROM shows WHERE id = ?').get(showId)) throw new UserError('That show no longer exists');
  }

  function saleWithLines(saleId) {
    const s = db.prepare('SELECT * FROM sales WHERE id = ?').get(saleId);
    if (!s) return null;
    s.items = db.prepare('SELECT * FROM sale_items WHERE sale_id = ? ORDER BY id').all(saleId);
    s.cogs_cents = s.items.reduce((a, l) => a + l.qty * l.unit_cost_cents, 0);
    s.net_cents = s.price_cents + s.shipping_charged_cents - s.fees_cents - s.shipping_cost_cents;
    s.profit_cents = s.net_cents - s.cogs_cents;
    return s;
  }

  const SALE_LIST_SQL = `SELECT s.*, COALESCE(c.cogs, 0) AS cogs_cents,
      (s.price_cents + s.shipping_charged_cents - s.fees_cents - s.shipping_cost_cents) AS net_cents,
      (s.price_cents + s.shipping_charged_cents - s.fees_cents - s.shipping_cost_cents - COALESCE(c.cogs, 0)) AS profit_cents,
      sh.title AS show_title
    FROM sales s
    LEFT JOIN (SELECT sale_id, SUM(qty * unit_cost_cents) AS cogs FROM sale_items GROUP BY sale_id) c ON c.sale_id = s.id
    LEFT JOIN shows sh ON sh.id = s.show_id`;

  r.get('/sales', h((req, res) => {
    const where = []; const args = [];
    if (req.query.from) { where.push('s.date >= ?'); args.push(String(req.query.from)); }
    if (req.query.to) { where.push('s.date <= ?'); args.push(String(req.query.to)); }
    if (req.query.show_id) { where.push('s.show_id = ?'); args.push(Number(req.query.show_id)); }
    if (req.query.q) {
      where.push('(lower(s.title) LIKE ? OR lower(s.buyer) LIKE ? OR lower(s.notes) LIKE ?)');
      const like = `%${String(req.query.q).toLowerCase()}%`; args.push(like, like, like);
    }
    const sql = `${SALE_LIST_SQL} ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY s.date DESC, s.id DESC LIMIT 5000`;
    res.json(db.prepare(sql).all(...args));
  }));
  r.get('/sales/:id', h((req, res) => {
    const s = saleWithLines(id(req));
    if (!s) throw new UserError('Sale not found', 404);
    res.json(s);
  }));

  r.post('/sales', h((req, res) => {
    const data = parse(saleSchema, req.body, res); if (!data) return;
    const saleId = db.transaction(() => {
      checkShow(data.show_id);
      const info = db.prepare(`INSERT INTO sales (date, platform, show_id, buyer, title, price_cents, shipping_charged_cents, fees_cents, shipping_cost_cents, notes)
        VALUES (@date, @platform, @show_id, @buyer, @title, @price_cents, @shipping_charged_cents, @fees_cents, @shipping_cost_cents, @notes)`)
        .run({ ...data, show_id: data.show_id ?? null });
      const sid = Number(info.lastInsertRowid);
      const names = applyLines(sid, data.items);
      if (!data.title) db.prepare('UPDATE sales SET title = ? WHERE id = ?').run(names || 'Sale', sid);
      return sid;
    })();
    res.status(201).json(saleWithLines(saleId));
  }));

  r.put('/sales/:id', h((req, res) => {
    const data = parse(saleSchema, req.body, res); if (!data) return;
    const saleId = id(req);
    db.transaction(() => {
      if (!db.prepare('SELECT 1 FROM sales WHERE id = ?').get(saleId)) throw new UserError('Sale not found', 404);
      checkShow(data.show_id);
      // Put the old cards back on the shelf, then take the new ones off.
      restoreLines(saleId);
      db.prepare(`UPDATE sales SET date=@date, platform=@platform, show_id=@show_id, buyer=@buyer, title=@title, price_cents=@price_cents,
        shipping_charged_cents=@shipping_charged_cents, fees_cents=@fees_cents, shipping_cost_cents=@shipping_cost_cents, notes=@notes WHERE id=@id`)
        .run({ ...data, show_id: data.show_id ?? null, id: saleId });
      const names = applyLines(saleId, data.items);
      if (!data.title) db.prepare('UPDATE sales SET title = ? WHERE id = ?').run(names || 'Sale', saleId);
    })();
    res.json(saleWithLines(saleId));
  }));

  r.delete('/sales/:id', h((req, res) => {
    const saleId = id(req);
    db.transaction(() => {
      if (!db.prepare('SELECT 1 FROM sales WHERE id = ?').get(saleId)) throw new UserError('Sale not found', 404);
      restoreLines(saleId);
      db.prepare('DELETE FROM sales WHERE id = ?').run(saleId);
    })();
    res.json({ ok: true });
  }));

  const importRow = z.object({
    date,
    platform: str(40).transform((v) => v || 'whatnot'),
    title: str(300),
    buyer: str(120),
    price_cents: cents,
    shipping_charged_cents: cents.default(0),
    fees_cents: cents.default(0),
    shipping_cost_cents: cents.default(0),
    cost_cents: cents.default(0),
    external_id: str(120),
    show_id: optId,
  });
  r.post('/sales/import', h((req, res) => {
    const rows = Array.isArray(req.body?.rows) ? req.body.rows : null;
    if (!rows || rows.length === 0) throw new UserError('Nothing to import');
    if (rows.length > 5000) throw new UserError('Please import 5000 rows or fewer at a time');
    const clean = rows.map((row, i) => {
      const p = importRow.safeParse(row);
      if (!p.success) throw new UserError(`Row ${i + 1}: ${p.error.issues[0].message}`);
      return p.data;
    });
    let imported = 0; let skipped = 0;
    const exists = db.prepare(`SELECT 1 FROM sales WHERE external_id = ? AND platform = ?`);
    db.transaction(() => {
      for (const c of clean) {
        if (c.show_id) checkShow(c.show_id);
        if (c.external_id && exists.get(c.external_id, c.platform)) { skipped++; continue; }
        const info = db.prepare(`INSERT INTO sales (date, platform, show_id, buyer, title, price_cents, shipping_charged_cents, fees_cents, shipping_cost_cents, external_id)
          VALUES (@date, @platform, @show_id, @buyer, @title, @price_cents, @shipping_charged_cents, @fees_cents, @shipping_cost_cents, @external_id)`)
          .run({ ...c, show_id: c.show_id ?? null, title: c.title || 'Imported sale' });
        insertLine.run(Number(info.lastInsertRowid), null, c.title || 'Imported sale', 1, c.cost_cents);
        imported++;
      }
    })();
    res.json({ imported, skipped });
  }));

  // ---------- Expenses ----------
  r.get('/expenses', h((req, res) => {
    materializeRecurring(db);
    const where = []; const args = [];
    if (req.query.from) { where.push('date >= ?'); args.push(String(req.query.from)); }
    if (req.query.to) { where.push('date <= ?'); args.push(String(req.query.to)); }
    if (req.query.category) { where.push('category = ?'); args.push(String(req.query.category)); }
    const sql = `SELECT * FROM expenses ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY date DESC, id DESC LIMIT 5000`;
    res.json(db.prepare(sql).all(...args));
  }));
  r.post('/expenses', h((req, res) => {
    const data = parse(expenseSchema, req.body, res); if (!data) return;
    const { items, ...exp } = data;
    if (items?.length) exp.category = 'inventory';
    let lotId = null;
    const out = db.transaction(() => {
      const info = db.prepare('INSERT INTO expenses (date, category, amount_cents, vendor, note) VALUES (@date, @category, @amount_cents, @vendor, @note)').run(exp);
      if (items?.length) {
        // A purchase of cards becomes a "lot" so its cost is shared across the cards.
        lotId = Number(db.prepare(`INSERT INTO lots (name, date, vendor, total_cost_cents, method, expense_id, notes) VALUES (?, ?, ?, ?, ?, ?, ?)`)
          .run(exp.vendor ? `Bought from ${exp.vendor}` : `Purchase ${exp.date}`, exp.date, exp.vendor, exp.amount_cents,
            req.body?.method === 'value' ? 'value' : 'even', info.lastInsertRowid, exp.note).lastInsertRowid);
        for (const it of items) insertItem.run({ ...it, lot_id: lotId });
        allocateLot(db, lotId);
      }
      return db.prepare('SELECT * FROM expenses WHERE id = ?').get(info.lastInsertRowid);
    })();
    res.status(201).json({ ...out, items_added: items?.length || 0, lot_id: lotId });
  }));
  r.put('/expenses/:id', h((req, res) => {
    const data = parse(expenseSchema.omit({ items: true }), req.body, res); if (!data) return;
    db.transaction(() => {
      const info = db.prepare('UPDATE expenses SET date=@date, category=@category, amount_cents=@amount_cents, vendor=@vendor, note=@note WHERE id=@id').run({ ...data, id: id(req) });
      if (!info.changes) throw new UserError('Expense not found', 404);
      // Changing what a card purchase cost re-splits that cost across its cards.
      const lot = db.prepare('SELECT id FROM lots WHERE expense_id = ?').get(id(req));
      if (lot) {
        db.prepare('UPDATE lots SET total_cost_cents = ?, date = ? WHERE id = ?').run(data.amount_cents, data.date, lot.id);
        allocateLot(db, lot.id);
      }
    })();
    res.json(db.prepare('SELECT * FROM expenses WHERE id = ?').get(id(req)));
  }));
  r.delete('/expenses/:id', h((req, res) => {
    const e = db.prepare('SELECT id, recurring_id, date FROM expenses WHERE id = ?').get(id(req));
    if (!e) throw new UserError('Expense not found', 404);
    db.transaction(() => {
      // Remember a deleted monthly bill so it isn't added back automatically.
      if (e.recurring_id) {
        db.exec('CREATE TABLE IF NOT EXISTS recurring_skips (recurring_id INTEGER NOT NULL, date TEXT NOT NULL, PRIMARY KEY (recurring_id, date))');
        db.prepare('INSERT OR IGNORE INTO recurring_skips (recurring_id, date) VALUES (?, ?)').run(e.recurring_id, e.date);
      }
      db.prepare('DELETE FROM expenses WHERE id = ?').run(e.id);
    })();
    res.json({ ok: true });
  }));

  // ---------- Shows ----------
  const SHOW_SQL = `SELECT sh.*, COUNT(s.id) AS sales_count, COALESCE(SUM(s.price_cents + s.shipping_charged_cents), 0) AS gross_cents,
      COALESCE(SUM(s.price_cents + s.shipping_charged_cents - s.fees_cents - s.shipping_cost_cents), 0) AS net_cents,
      COALESCE(SUM(c.cogs), 0) AS cogs_cents
    FROM shows sh
    LEFT JOIN sales s ON s.show_id = sh.id
    LEFT JOIN (SELECT sale_id, SUM(qty * unit_cost_cents) AS cogs FROM sale_items GROUP BY sale_id) c ON c.sale_id = s.id`;
  const showOut = (row) => row && { ...row, checklist: JSON.parse(row.checklist || '[]'), profit_cents: row.net_cents - row.cogs_cents };
  r.get('/shows', h((req, res) => {
    res.json(db.prepare(`${SHOW_SQL} GROUP BY sh.id ORDER BY sh.date DESC, sh.time DESC, sh.id DESC`).all().map(showOut));
  }));
  r.get('/shows/:id', h((req, res) => {
    const row = showOut(db.prepare(`${SHOW_SQL} WHERE sh.id = ? GROUP BY sh.id`).get(id(req)));
    if (!row) throw new UserError('Show not found', 404);
    res.json(row);
  }));
  r.post('/shows', h((req, res) => {
    const data = parse(showSchema, req.body, res); if (!data) return;
    if (!req.body?.checklist) data.checklist = getSettings(db).showChecklist.map((text) => ({ text, done: false }));
    const info = db.prepare(`INSERT INTO shows (title, date, time, platform, status, checklist, notes, peak_viewers, new_followers)
      VALUES (@title, @date, @time, @platform, @status, @checklist, @notes, @peak_viewers, @new_followers)`)
      .run({ ...data, checklist: JSON.stringify(data.checklist), peak_viewers: data.peak_viewers ?? null, new_followers: data.new_followers ?? null });
    res.status(201).json(showOut(db.prepare(`${SHOW_SQL} WHERE sh.id = ? GROUP BY sh.id`).get(info.lastInsertRowid)));
  }));
  r.put('/shows/:id', h((req, res) => {
    const data = parse(showSchema, req.body, res); if (!data) return;
    const info = db.prepare(`UPDATE shows SET title=@title, date=@date, time=@time, platform=@platform, status=@status, checklist=@checklist, notes=@notes,
      peak_viewers=@peak_viewers, new_followers=@new_followers WHERE id=@id`)
      .run({ ...data, checklist: JSON.stringify(data.checklist), peak_viewers: data.peak_viewers ?? null, new_followers: data.new_followers ?? null, id: id(req) });
    if (!info.changes) throw new UserError('Show not found', 404);
    res.json(showOut(db.prepare(`${SHOW_SQL} WHERE sh.id = ? GROUP BY sh.id`).get(id(req))));
  }));
  r.delete('/shows/:id', h((req, res) => {
    // Sales stay (they're real money); they just lose their link to the show.
    const info = db.prepare('DELETE FROM shows WHERE id = ?').run(id(req));
    if (!info.changes) throw new UserError('Show not found', 404);
    res.json({ ok: true });
  }));

  // ---------- Channels / followers ----------
  r.get('/channels', h((req, res) => {
    res.json(db.prepare('SELECT * FROM channel_stats ORDER BY date ASC, id ASC').all());
  }));
  r.post('/channels', h((req, res) => {
    const data = parse(channelSchema, req.body, res); if (!data) return;
    // One number per channel per day: a second entry on the same day replaces the first.
    db.prepare('DELETE FROM channel_stats WHERE channel = ? AND date = ?').run(data.channel, data.date);
    const info = db.prepare('INSERT INTO channel_stats (date, channel, followers) VALUES (@date, @channel, @followers)').run(data);
    res.status(201).json(db.prepare('SELECT * FROM channel_stats WHERE id = ?').get(info.lastInsertRowid));
  }));
  r.delete('/channels/:id', h((req, res) => {
    const info = db.prepare('DELETE FROM channel_stats WHERE id = ?').run(id(req));
    if (!info.changes) throw new UserError('Entry not found', 404);
    res.json({ ok: true });
  }));

  // ---------- Summary / dashboard ----------
  r.get('/summary', h((req, res) => {
    const from = date.safeParse(req.query.from).success ? req.query.from : '0000-01-01';
    const to = date.safeParse(req.query.to).success ? req.query.to : '9999-12-31';
    const settings = getSettings(db);
    materializeRecurring(db);

    const salesAgg = (a, b) => db.prepare(`SELECT COUNT(*) AS count,
        COALESCE(SUM(price_cents),0) AS price, COALESCE(SUM(shipping_charged_cents),0) AS ship_in,
        COALESCE(SUM(fees_cents),0) AS fees, COALESCE(SUM(shipping_cost_cents),0) AS ship_out
      FROM sales WHERE date >= ? AND date <= ?`).get(a, b);
    const cogsAgg = (a, b) => db.prepare(`SELECT COALESCE(SUM(si.qty * si.unit_cost_cents),0) AS cogs FROM sale_items si JOIN sales s ON s.id = si.sale_id WHERE s.date >= ? AND s.date <= ?`).get(a, b).cogs;
    const expAgg = (a, b) => db.prepare(`SELECT category, COALESCE(SUM(amount_cents),0) AS total FROM expenses WHERE date >= ? AND date <= ? GROUP BY category`).all(a, b);

    const s = salesAgg(from, to);
    const cogs = cogsAgg(from, to);
    const exp = expAgg(from, to);
    const expenseByCat = Object.fromEntries(EXPENSE_CATEGORIES.map((c) => [c, 0]));
    for (const e of exp) expenseByCat[e.category] = (expenseByCat[e.category] || 0) + e.total;
    const expensesTotal = Object.values(expenseByCat).reduce((a, b) => a + b, 0);
    const aiCents = Math.round(aiCostMicro(db, from, to) / 10000);
    const operating = expensesTotal - (expenseByCat.inventory || 0) + aiCents;
    const gross = s.price + s.ship_in;
    const moneyIn = gross - s.fees - s.ship_out;
    const profit = moneyIn - cogs - operating;

    const all = salesAgg('0000-01-01', '9999-12-31');
    const allExp = db.prepare('SELECT COALESCE(SUM(amount_cents),0) AS t FROM expenses').get().t;
    const allAi = Math.round(aiCostMicro(db) / 10000);
    const cashBalance = settings.startingCashCents + (all.price + all.ship_in - all.fees - all.ship_out) - allExp - allAi;

    const inv = db.prepare(`SELECT COUNT(*) AS items, COALESCE(SUM(qty),0) AS units, COALESCE(SUM(qty * cost_cents),0) AS cost, COALESCE(SUM(qty * price_cents),0) AS value FROM items WHERE qty > 0`).get();

    // Chart series: by day for short ranges, by month for long ones.
    const spanDays = from === '0000-01-01' ? 9999 : (Date.parse(to) - Date.parse(from)) / 864e5;
    const bucket = spanDays <= 62 ? 'date' : "substr(date, 1, 7)";
    const series = new Map();
    const get = (k) => { if (!series.has(k)) series.set(k, { bucket: k, moneyIn: 0, moneyOut: 0, profit: 0 }); return series.get(k); };
    for (const row of db.prepare(`SELECT ${bucket.replace(/date/g, 's.date')} AS b, SUM(s.price_cents + s.shipping_charged_cents - s.fees_cents - s.shipping_cost_cents) AS m,
        SUM(COALESCE(c.cogs,0)) AS cogs FROM sales s LEFT JOIN (SELECT sale_id, SUM(qty*unit_cost_cents) AS cogs FROM sale_items GROUP BY sale_id) c ON c.sale_id = s.id
        WHERE s.date >= ? AND s.date <= ? GROUP BY b`).all(from, to)) {
      const x = get(row.b); x.moneyIn += row.m; x.profit += row.m - row.cogs;
    }
    for (const row of db.prepare(`SELECT ${bucket} AS b, SUM(amount_cents) AS t, SUM(CASE WHEN category = 'inventory' THEN 0 ELSE amount_cents END) AS op
        FROM expenses WHERE date >= ? AND date <= ? GROUP BY b`).all(from, to)) {
      const x = get(row.b); x.moneyOut += row.t; x.profit -= row.op;
    }
    const chart = [...series.values()].sort((a, b) => a.bucket.localeCompare(b.bucket));

    const byPlatform = db.prepare(`SELECT platform, COUNT(*) AS count, SUM(price_cents + shipping_charged_cents) AS gross FROM sales WHERE date >= ? AND date <= ? GROUP BY platform ORDER BY gross DESC`).all(from, to);
    const bestSales = db.prepare(`${SALE_LIST_SQL} WHERE s.date >= ? AND s.date <= ? ORDER BY s.price_cents DESC LIMIT 5`).all(from, to);

    const recent = db.prepare(`SELECT * FROM (
        SELECT 'sale' AS type, id, date, title AS label, (price_cents + shipping_charged_cents - fees_cents - shipping_cost_cents) AS amount_cents, created_at FROM sales
        UNION ALL SELECT 'expense', id, date, CASE WHEN vendor != '' THEN vendor ELSE category END, -amount_cents, created_at FROM expenses
        UNION ALL SELECT 'item', id, substr(created_at,1,10), name, qty, created_at FROM items
      ) ORDER BY created_at DESC, id DESC LIMIT 10`).all();

    const today = new Date().toISOString().slice(0, 10);
    const nextShow = db.prepare(`SELECT * FROM shows WHERE status = 'planned' AND date >= ? ORDER BY date ASC, time ASC LIMIT 1`).get(req.query.today || today);

    const lowCost = db.prepare(`SELECT COUNT(*) AS n FROM items WHERE qty > 0 AND cost_cents = 0`).get().n;

    res.json({
      range: { from, to },
      sales: { count: s.count, itemTotal: s.price, shippingCharged: s.ship_in, fees: s.fees, shippingCost: s.ship_out, gross, avgSale: s.count ? Math.round(s.price / s.count) : 0 },
      cogs, expenses: expenseByCat, expensesTotal, operating,
      moneyIn, moneyOut: expensesTotal + aiCents, profit, aiCents,
      cashBalance,
      inventory: inv,
      chart, byPlatform, bestSales, recent,
      nextShow: nextShow ? { ...nextShow, checklist: JSON.parse(nextShow.checklist || '[]') } : null,
      tips: { itemsWithoutCost: lowCost },
    });
  }));

  // ---------- Export / backup ----------
  const csvCell = (v) => {
    if (v === null || v === undefined) return '';
    let s = String(v);
    // Stop spreadsheet apps from treating text as a formula.
    if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = `'${s}`;
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const toCsv = (cols, rows) => [cols.map((c) => c[0]).join(','), ...rows.map((r) => cols.map((c) => csvCell(c[1](r))).join(','))].join('\r\n');
  const d = (c) => (c / 100).toFixed(2);

  r.get('/export/:kind', h((req, res) => {
    const kind = req.params.kind;
    let csv;
    if (kind === 'sales') {
      const rows = db.prepare(`${SALE_LIST_SQL} ORDER BY s.date, s.id`).all();
      csv = toCsv([
        ['Date', (r) => r.date], ['Platform', (r) => r.platform], ['Show', (r) => r.show_title || ''], ['What sold', (r) => r.title], ['Buyer', (r) => r.buyer],
        ['Sale price', (r) => d(r.price_cents)], ['Shipping charged', (r) => d(r.shipping_charged_cents)], ['Platform fees', (r) => d(r.fees_cents)],
        ['Shipping cost', (r) => d(r.shipping_cost_cents)], ['Money in', (r) => d(r.net_cents)], ['Card cost', (r) => d(r.cogs_cents)], ['Profit', (r) => d(r.profit_cents)], ['Notes', (r) => r.notes],
      ], rows);
    } else if (kind === 'expenses') {
      const rows = db.prepare('SELECT * FROM expenses ORDER BY date, id').all();
      csv = toCsv([['Date', (r) => r.date], ['Category', (r) => r.category], ['Amount', (r) => d(r.amount_cents)], ['Where / who', (r) => r.vendor], ['Note', (r) => r.note]], rows);
    } else if (kind === 'inventory') {
      const rows = db.prepare('SELECT * FROM items ORDER BY name').all();
      csv = toCsv([
        ['Name', (r) => r.name], ['Set', (r) => r.set_name], ['Number', (r) => r.card_number], ['Type', (r) => r.kind], ['Condition', (r) => r.condition], ['Qty', (r) => r.qty],
        ['Cost each', (r) => d(r.cost_cents)], ['Price each', (r) => d(r.price_cents)], ['Location', (r) => r.location], ['Notes', (r) => r.notes],
      ], rows);
    } else {
      throw new UserError('Unknown export', 404);
    }
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${kind}-${new Date().toISOString().slice(0, 10)}.csv"`);
    res.send('﻿' + csv);
  }));

  r.get('/backup', h((req, res) => {
    const out = { exportedAt: new Date().toISOString(), version: 1 };
    for (const t of ['settings', 'items', 'shows', 'sales', 'sale_items', 'expenses', 'channel_stats']) out[t] = db.prepare(`SELECT * FROM ${t}`).all();
    res.setHeader('Content-Disposition', `attachment; filename="card-shop-backup-${new Date().toISOString().slice(0, 10)}.json"`);
    res.json(out);
  }));

  // Shared with the extras router (bulk add from a scan).
  r.insertItem = (row, lotId) => {
    const p = itemSchema.safeParse({ ...row, lot_id: lotId ?? row?.lot_id ?? null });
    if (!p.success) throw new UserError(`${row?.name || 'Card'}: ${p.error.issues[0].message}`);
    return Number(insertItem.run(p.data).lastInsertRowid);
  };
  r.outItem = outItem;

  r.use((err, req, res, next) => { // eslint-disable-line no-unused-vars
    if (err instanceof UserError) return res.status(err.status).json({ error: err.message });
    console.error(err);
    res.status(500).json({ error: 'Something went wrong on the server. Please try again.' });
  });

  return r;
}

export { money };
