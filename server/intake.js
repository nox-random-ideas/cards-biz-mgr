// "Add cards" drafts: one place to catalog cards when you get them.
// A draft lives on the server so nothing is lost if the phone locks or the tab closes.
// Photos are read by AI as they arrive; confident matches are marked ready, unsure
// ones ask for a quick look. Committing saves the cards (and the purchase) in one go.
import express from 'express';
import fs from 'node:fs';
import { z } from 'zod';
import { getSettings } from './db.js';
import { readPhoto, photoPath } from './photos.js';
import { allocateLot } from './extras.js';
import { AiError, ownResultSchema } from './ai.js';

class UserError extends Error { constructor(m, s = 400) { super(m); this.status = s; } }

const SOURCES = ['bought', 'opened', 'gift', 'own', 'lot'];
const CONDITIONS = ['NM', 'LP', 'MP', 'HP', 'DMG'];
// Which TCGplayer price list fits what the AI saw on the card.
const VARIANT_KEYS = {
  holo: ['holofoil', 'unlimited-holofoil', '1st-edition-holofoil'],
  reverse_holo: ['reverse-holofoil'],
  normal: ['normal', 'unlimited', '1st-edition'],
};

/** Market price for the version of the card we think it is. */
export function variantMarket(card, aiVariant) {
  if (!card) return { market: null, variant: '' };
  const list = card.tcgplayer?.variants || [];
  for (const key of VARIANT_KEYS[aiVariant] || []) {
    const v = list.find((x) => x.variant === key && (x.marketCents ?? x.midCents) != null);
    if (v) return { market: v.marketCents ?? v.midCents, variant: v.variant };
  }
  return { market: card.marketCents, variant: card.marketVariant || '' };
}

/** Asking price from market price using the shop's rule. */
export function listPrice(marketCents, settings) {
  if (!marketCents || marketCents <= 0) return 0;
  const p = Math.round((marketCents * (settings.listPricePct ?? 100)) / 100);
  if (settings.listRounding === 'up99') return Math.ceil((p + 1) / 100) * 100 - 1; // 5.63 → 5.99, 12.00 → 12.99
  if (settings.listRounding === 'whole') return Math.max(100, Math.round(p / 100) * 100);
  return p;
}

const rowFields = z.object({
  name: z.string().trim().max(200).optional(),
  set_name: z.string().trim().max(120).optional(),
  card_number: z.string().trim().max(40).optional(),
  qty: z.coerce.number().int().min(1).max(10000).optional(),
  condition: z.string().trim().max(40).optional(),
  kind: z.enum(['single', 'graded', 'sealed', 'lot', 'other']).optional(),
  price_cents: z.coerce.number().int().min(0).max(100_000_000).optional(),
  status: z.enum(['ready', 'check', 'skipped']).optional(),
  catalog_id: z.string().trim().max(60).regex(/^[A-Za-z0-9._-]*$/).optional(),
  notes: z.string().trim().max(500).optional(),
});
const intakeFields = z.object({
  source: z.enum(SOURCES).optional(),
  vendor: z.string().trim().max(120).optional(),
  cost_cents: z.coerce.number().int().min(0).max(100_000_000).optional(),
  method: z.enum(['value', 'even']).optional(),
  sealed_item_id: z.coerce.number().int().positive().nullable().optional(),
  sealed_qty: z.coerce.number().int().min(1).max(1000).optional(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  note: z.string().trim().max(500).optional(),
  lot_id: z.coerce.number().int().positive().nullable().optional(),
});

export function createIntake({ db, catalog, ai, photosDir, insertItem }) {
  const r = express.Router();
  const uid = (req) => req.user?.id ?? null;
  const openFor = (req) => {
    const mine = db.prepare("SELECT id FROM intakes WHERE status = 'open' AND created_by IS ? ORDER BY id DESC LIMIT 1").get(uid(req));
    if (mine || uid(req) == null) return mine;
    // A batch started before batches belonged to people: the first person to open it takes it over.
    const legacy = db.prepare("SELECT id FROM intakes WHERE status = 'open' AND created_by IS NULL ORDER BY id DESC LIMIT 1").get();
    if (legacy) db.prepare('UPDATE intakes SET created_by = ? WHERE id = ? AND created_by IS NULL').run(uid(req), legacy.id);
    return legacy;
  };
  const h = (fn) => async (req, res, next) => {
    try { await fn(req, res); } catch (e) {
      // Our own errors, AI errors and validation errors from shared code all carry a 4xx status.
      if (e && Number.isInteger(e.status) && ((e.status >= 400 && e.status < 500) || e.expose)) return res.status(e.status).json({ error: e.message });
      next(e);
    }
  };
  const num = (v) => { const n = Number(v); if (!Number.isInteger(n) || n <= 0) throw new UserError('Bad id'); return n; };
  const getIntake = (id, req) => {
    const it = db.prepare('SELECT * FROM intakes WHERE id = ? AND created_by IS ?').get(id, uid(req));
    if (!it) throw new UserError('This batch was not found. It may have been finished or discarded.', 404);
    if (it.status !== 'open') throw new UserError('This batch is already finished.', 409);
    return it;
  };
  const touch = (id) => db.prepare("UPDATE intakes SET updated_at = datetime('now') WHERE id = ?").run(id);

  function rowOut(row) {
    let aiInfo = null; let matches = [];
    try { aiInfo = JSON.parse(row.ai); } catch { aiInfo = null; }
    try { matches = JSON.parse(row.matches); } catch { matches = []; }
    const owned = row.catalog_id ? db.prepare('SELECT COALESCE(SUM(qty), 0) AS n FROM items WHERE catalog_id = ?').get(row.catalog_id).n : 0;
    return { ...row, ai: aiInfo, matches, owned, price_locked: Boolean(row.price_locked) };
  }
  function full(id) {
    const it = db.prepare('SELECT * FROM intakes WHERE id = ?').get(id);
    const rows = db.prepare('SELECT * FROM intake_rows WHERE intake_id = ? ORDER BY id').all(id).map(rowOut);
    const sealed = it.sealed_item_id ? db.prepare('SELECT id, name, qty, cost_cents FROM items WHERE id = ?').get(it.sealed_item_id) : null;
    const lot = it.lot_id ? db.prepare('SELECT id, name, total_cost_cents FROM lots WHERE id = ?').get(it.lot_id) : null;
    return { ...it, sealed, lot, rows };
  }

  /** Fields for a row from a card-database match. */
  function fromCatalog(card, aiVariant, settings) {
    const { market, variant } = variantMarket(card, aiVariant);
    return {
      catalog_id: card.id, name: card.name, set_name: card.setName,
      card_number: card.setTotal ? `${card.number}/${card.setTotal}` : card.number,
      rarity: card.rarity || '', image_url: card.image || '', variant,
      market_cents: market ?? null, price_cents: listPrice(market, settings),
    };
  }

  const insertRow = db.prepare(`INSERT INTO intake_rows (intake_id, photo, ai, matches, catalog_id, name, set_name, card_number, rarity, image_url,
      kind, condition, variant, qty, market_cents, price_cents, status, notes)
    VALUES (@intake_id, @photo, @ai, @matches, @catalog_id, @name, @set_name, @card_number, @rarity, @image_url,
      @kind, @condition, @variant, @qty, @market_cents, @price_cents, @status, @notes)`);
  const blankRow = (intakeId) => ({
    intake_id: intakeId, photo: '', ai: 'null', matches: '[]', catalog_id: '', name: '', set_name: '', card_number: '', rarity: '', image_url: '',
    kind: 'single', condition: 'NM', variant: '', qty: 1, market_cents: null, price_cents: 0, status: 'ready', notes: '',
  });

  /** Adds a row, or bumps the quantity of the same card already in this batch. Returns { id, merged }. */
  function addOrMerge(row) {
    if (row.catalog_id) {
      const same = db.prepare(`SELECT id FROM intake_rows WHERE intake_id = ? AND catalog_id = ? AND condition = ? AND kind = ? AND variant = ? AND status != 'skipped'`)
        .get(row.intake_id, row.catalog_id, row.condition, row.kind, row.variant);
      if (same) {
        db.prepare('UPDATE intake_rows SET qty = qty + ? WHERE id = ?').run(row.qty, same.id);
        return { id: same.id, merged: true };
      }
    }
    return { id: Number(insertRow.run(row).lastInsertRowid), merged: false };
  }

  // ---------- the batch ----------
  r.get('/intakes/current', h((req, res) => {
    const it = openFor(req);
    res.json(it ? full(it.id) : null);
  }));
  r.post('/intakes', h((req, res) => {
    const open = openFor(req);
    if (open) return res.json(full(open.id)); // one batch per person at a time keeps things simple
    const p = intakeFields.safeParse(req.body ?? {});
    if (!p.success) throw new UserError(p.error.issues[0].message);
    const d = p.data;
    const id = Number(db.prepare('INSERT INTO intakes (source, vendor, cost_cents, method, date, created_by) VALUES (?, ?, ?, ?, ?, ?)')
      .run(d.source || 'own', d.vendor || '', d.cost_cents || 0, d.method || 'value', d.date || new Date().toISOString().slice(0, 10), uid(req)).lastInsertRowid);
    res.status(201).json(full(id));
  }));
  r.put('/intakes/:id', h((req, res) => {
    const it = getIntake(num(req.params.id), req);
    const p = intakeFields.safeParse(req.body ?? {});
    if (!p.success) throw new UserError(p.error.issues[0].message);
    const d = { ...it, ...p.data };
    if (d.source !== 'opened') d.sealed_item_id = null;
    if (d.source !== 'lot') d.lot_id = null;
    if (d.lot_id && !db.prepare('SELECT 1 FROM lots WHERE id = ?').get(d.lot_id)) throw new UserError('That lot no longer exists.', 404);
    db.prepare(`UPDATE intakes SET source=?, vendor=?, cost_cents=?, method=?, sealed_item_id=?, sealed_qty=?, date=?, note=?, lot_id=?, updated_at=datetime('now') WHERE id=?`)
      .run(d.source, d.vendor, d.cost_cents, d.method, d.sealed_item_id ?? null, d.sealed_qty, d.date, d.note, d.lot_id ?? null, it.id);
    res.json(full(it.id));
  }));
  r.delete('/intakes/:id', h((req, res) => {
    const it = getIntake(num(req.params.id), req);
    const photos = db.prepare("SELECT DISTINCT photo FROM intake_rows WHERE intake_id = ? AND photo != ''").all(it.id).map((x) => x.photo);
    db.prepare('DELETE FROM intakes WHERE id = ?').run(it.id);
    // Photos only this batch used are deleted too.
    for (const url of photos) {
      const used = db.prepare("SELECT 1 FROM items WHERE photos LIKE ? LIMIT 1").get(`%${url}%`);
      const p = photoPath(photosDir, url);
      if (!used && p) fs.rmSync(p, { force: true });
    }
    res.json({ ok: true });
  }));

  // ---------- adding cards ----------
  r.post('/intakes/:id/photos', h(async (req, res) => {
    const it = getIntake(num(req.params.id), req);
    const photo = readPhoto(photosDir, req.body?.photo);
    if (!photo) throw new UserError('Take or choose a photo first.');
    const settings = getSettings(db);
    const added = []; const merged = []; let warning = ''; let credits = 0; let reading = {};

    let cards = null;
    if (req.body?.own) {
      // Read in the person's browser with their own AI: we only get the card details, never their key.
      const own = ownResultSchema.safeParse(req.body.own);
      if (!own.success) warning = 'Your AI sent back something we could not read. Search for this card below.';
      else if (own.data.cards) {
        cards = own.data.cards;
        ai.recordOwn({ provider: own.data.provider, model: own.data.model, ok: true, cards: cards.length });
        if (!cards.length) warning = "Couldn't spot a card in that photo. Try closer, flatter, with more light.";
      } else {
        warning = own.data.error || 'Your AI could not read that photo. Search for this card below.';
        ai.recordOwn({ provider: own.data.provider, model: own.data.model, ok: false, cards: 0 });
      }
    } else if (!ai.available()) {
      warning = 'AI card reading is off, so search for this card below (or connect your own AI in Settings → AI).';
    } else {
      try {
        const out = await ai.identify({ image: photo.data, mediaType: photo.mediaType, userId: req.user.id });
        cards = out.cards; credits = out.credits; reading = out;
        if (!cards.length) warning = "Couldn't spot a card in that photo (no credits used). Try closer, flatter, with more light.";
      } catch (e) {
        if (!(e instanceof AiError)) throw e;
        warning = e.message; // keep the photo so the work isn't lost
      }
    }
    // 1) Work out every row (this waits on the card database), 2) then save them in one go.
    const pending = [];
    if (!cards?.length) {
      pending.push({ ...blankRow(it.id), photo: req.body.photo, status: 'check', notes: '' });
    } else {
      for (const c of cards) {
        let matches = [];
        try { matches = c.category === 'card' ? await catalog.match(c, { limit: 4 }) : []; } catch { matches = []; }
        const best = matches[0] || null;
        const graded = c.is_graded && c.grading_company;
        const confident = c.confidence === 'high' && (c.category !== 'card' || (best && best.score >= 12));
        const base = {
          ...blankRow(it.id), photo: req.body.photo, ai: JSON.stringify(c), matches: JSON.stringify(matches),
          name: c.name, set_name: c.set_name, card_number: c.card_number,
          kind: graded ? 'graded' : c.category === 'sealed' ? 'sealed' : 'single',
          condition: graded ? `${c.grading_company} ${c.grade}`.trim() : CONDITIONS.includes(c.condition_guess) ? c.condition_guess : 'NM',
          status: confident ? 'ready' : 'check', notes: c.notes || '',
        };
        pending.push(best ? { ...base, ...fromCatalog(best, c.variant, settings) } : base);
      }
    }
    // No awaits from here on: the batch can't be saved or discarded half-way through.
    const stillOpen = db.prepare('SELECT status FROM intakes WHERE id = ?').get(it.id);
    if (!stillOpen || stillOpen.status !== 'open') {
      ai.refund(reading, 'batch closed while reading');
      throw new UserError('This batch was saved or discarded while that photo was being read, so it was not added. Snap it again in a new batch.', 409);
    }
    db.transaction(() => {
      for (const row of pending) { const { id, merged: m } = addOrMerge(row); (m ? merged : added).push(id); }
    })();
    touch(it.id);
    res.json({ ...full(it.id), added, merged, warning, credits });
  }));

  r.post('/intakes/:id/rows', h(async (req, res) => {
    const it = getIntake(num(req.params.id), req);
    const p = rowFields.safeParse(req.body ?? {});
    if (!p.success) throw new UserError(p.error.issues[0].message);
    const d = p.data;
    const settings = getSettings(db);
    let row = { ...blankRow(it.id), kind: d.kind || 'single', condition: d.condition || 'NM', qty: d.qty || 1 };
    if (d.catalog_id) {
      const card = await catalog.card(d.catalog_id);
      if (!card) throw new UserError('That card was not found in the card database.', 404);
      row = { ...row, ...fromCatalog(card, '', settings), matches: JSON.stringify([card]) };
    } else {
      if (!d.name) throw new UserError('Give it a name.');
      row = { ...row, name: d.name, set_name: d.set_name || '', card_number: d.card_number || '', price_cents: d.price_cents || 0, notes: d.notes || '' };
    }
    if (d.price_cents != null && d.catalog_id) row.price_cents = d.price_cents;
    const { id, merged } = addOrMerge(row);
    touch(it.id);
    res.status(201).json({ ...full(it.id), added: merged ? [] : [id], merged: merged ? [id] : [] });
  }));

  r.put('/intakes/:id/rows/:rid', h(async (req, res) => {
    const it = getIntake(num(req.params.id), req);
    const row = db.prepare('SELECT * FROM intake_rows WHERE id = ? AND intake_id = ?').get(num(req.params.rid), it.id);
    if (!row) throw new UserError('Card not found in this batch', 404);
    const p = rowFields.safeParse(req.body ?? {});
    if (!p.success) throw new UserError(p.error.issues[0].message);
    const d = p.data;
    const next = { ...row };
    if (d.catalog_id !== undefined && d.catalog_id !== row.catalog_id) {
      if (d.catalog_id) {
        // Picked a different match: refresh name/set/price from the card database.
        let matches = []; try { matches = JSON.parse(row.matches); } catch { matches = []; }
        const card = matches.find((m) => m.id === d.catalog_id) || await catalog.card(d.catalog_id);
        if (!card) throw new UserError('That card was not found in the card database.', 404);
        let aiInfo = null; try { aiInfo = JSON.parse(row.ai); } catch { aiInfo = null; }
        const f = fromCatalog(card, aiInfo?.variant || '', getSettings(db));
        Object.assign(next, f, row.price_locked ? { price_cents: row.price_cents } : {});
        if (!matches.some((m) => m.id === card.id)) next.matches = JSON.stringify([card, ...matches].slice(0, 5));
        next.status = 'ready';
      } else {
        Object.assign(next, { catalog_id: '', market_cents: null, image_url: '', variant: '' });
      }
    }
    for (const k of ['name', 'set_name', 'card_number', 'qty', 'condition', 'kind', 'status', 'notes']) if (d[k] !== undefined) next[k] = d[k];
    if (d.price_cents !== undefined) { next.price_cents = d.price_cents; next.price_locked = 1; }
    if (next.status === 'ready' && !next.name.trim()) throw new UserError('Give it a name first (or search for it).');
    db.prepare(`UPDATE intake_rows SET catalog_id=@catalog_id, name=@name, set_name=@set_name, card_number=@card_number, rarity=@rarity, image_url=@image_url,
      kind=@kind, condition=@condition, variant=@variant, qty=@qty, market_cents=@market_cents, price_cents=@price_cents, price_locked=@price_locked,
      status=@status, notes=@notes, matches=@matches WHERE id=@id`).run(next);
    touch(it.id);
    res.json(full(it.id));
  }));

  r.delete('/intakes/:id/rows/:rid', h((req, res) => {
    const it = getIntake(num(req.params.id), req);
    const info = db.prepare('DELETE FROM intake_rows WHERE id = ? AND intake_id = ?').run(num(req.params.rid), it.id);
    if (!info.changes) throw new UserError('Card not found in this batch', 404);
    touch(it.id);
    res.json(full(it.id));
  }));

  // ---------- finish: save everything at once ----------
  r.post('/intakes/:id/commit', h((req, res) => {
    const it = getIntake(num(req.params.id), req);
    const rows = db.prepare("SELECT * FROM intake_rows WHERE intake_id = ? AND status != 'skipped' ORDER BY id").all(it.id);
    const unsure = rows.filter((x) => x.status === 'check');
    if (unsure.length && req.body?.force !== true) {
      throw new UserError(`${unsure.length} card${unsure.length === 1 ? ' needs' : 's need'} a quick look first.`, 409);
    }
    const nameless = rows.find((x) => !x.name.trim());
    if (nameless) throw new UserError('One card has no name yet. Search for it, type a name, or skip it.');
    if (it.source === 'bought' && it.cost_cents <= 0) throw new UserError('How much did you pay? (Pick "Gift / trade" if it was free.)');
    if (it.source !== 'bought' && !rows.length) throw new UserError('Add at least one card first.');
    let sealed = null;
    if (it.source === 'lot' && !(it.lot_id && db.prepare('SELECT 1 FROM lots WHERE id = ?').get(it.lot_id))) throw new UserError('Pick which bulk lot these cards belong to.');
    if (it.source === 'opened') {
      sealed = it.sealed_item_id ? db.prepare('SELECT * FROM items WHERE id = ?').get(it.sealed_item_id) : null;
      if (!sealed) throw new UserError('Pick which sealed product you opened.');
      if (sealed.qty < it.sealed_qty) throw new UserError(`You only have ${sealed.qty} of "${sealed.name}".`);
    }

    const result = db.transaction(() => {
      let lotId = it.source === 'lot' ? it.lot_id : null;
      if (it.source === 'bought') {
        const exp = db.prepare("INSERT INTO expenses (date, category, amount_cents, vendor, note) VALUES (?, 'inventory', ?, ?, ?)")
          .run(it.date, it.cost_cents, it.vendor, it.note || `Bought ${rows.reduce((a, x) => a + x.qty, 0)} cards`);
        if (rows.length) {
          lotId = Number(db.prepare('INSERT INTO lots (name, date, vendor, total_cost_cents, method, expense_id, notes) VALUES (?, ?, ?, ?, ?, ?, ?)')
            .run(it.vendor ? `Bought from ${it.vendor}` : `Purchase ${it.date}`, it.date, it.vendor, it.cost_cents, it.method, exp.lastInsertRowid, it.note).lastInsertRowid);
        }
      } else if (it.source === 'opened') {
        // The sealed product's cost moves to the cards that came out of it.
        db.prepare("UPDATE items SET qty = qty - ?, opened_qty = opened_qty + ?, updated_at = datetime('now') WHERE id = ?").run(it.sealed_qty, it.sealed_qty, sealed.id);
        lotId = Number(db.prepare('INSERT INTO lots (name, date, vendor, total_cost_cents, method, notes) VALUES (?, ?, ?, ?, ?, ?)')
          .run(`Opened ${it.sealed_qty}× ${sealed.name}`, it.date, '', sealed.cost_cents * it.sealed_qty, it.method, it.note).lastInsertRowid);
      }
      let units = 0; let value = 0;
      for (const x of rows) {
        insertItem({
          name: x.name.trim(), set_name: x.set_name, card_number: x.card_number, kind: x.kind, condition: x.condition || 'NM', qty: x.qty,
          cost_cents: 0, price_cents: x.price_cents, image_url: x.image_url, notes: x.notes, photos: x.photo ? [x.photo] : [],
          catalog_id: x.catalog_id, rarity: x.rarity, market_cents: x.market_cents,
        }, lotId);
        units += x.qty; value += x.qty * (x.market_cents ?? x.price_cents ?? 0);
      }
      if (lotId) allocateLot(db, lotId);
      db.prepare("UPDATE intakes SET status = 'done', lot_id = ?, committed_at = datetime('now') WHERE id = ?").run(lotId, it.id);
      return { added: rows.length, units, value, lotId };
    })();
    res.json(result);
  }));

  return r;
}
