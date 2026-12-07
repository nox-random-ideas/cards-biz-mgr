import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openDb } from '../db.js';
import { costMicro } from '../ai.js';
import { startApp, signUp } from './helpers.js';

let env; let base; let cookie = ''; let tmp;
const aiCalls = [];
let aiReply = null;

// A tiny fake of the TCGdex API.
const CARDS = {
  'sv03-125': { id: 'sv03-125', localId: '125', name: 'Charizard ex', image: 'https://assets.tcgdex.net/en/sv/sv03/125', rarity: 'Double rare', category: 'Pokemon',
    set: { id: 'sv03', name: 'Obsidian Flames', cardCount: { official: 197 } },
    pricing: { tcgplayer: { unit: 'USD', updated: '2026-11-06', holofoil: { productId: 509879, lowPrice: 3.51, midPrice: 6, highPrice: 112.79, marketPrice: 5.63 } },
      cardmarket: { unit: 'EUR', trend: 3.98, avg30: 3.73, low: 1.99 } } },
  'base1-58': { id: 'base1-58', localId: '58', name: 'Pikachu', image: 'https://assets.tcgdex.net/en/base/base1/58', rarity: 'Common', category: 'Pokemon',
    set: { id: 'base1', name: 'Base Set', cardCount: { official: 102 } },
    pricing: { tcgplayer: { unit: 'USD', normal: { productId: 1, marketPrice: 11.58, lowPrice: 5, midPrice: 12 } } } },
  'A2b-010': { id: 'A2b-010', localId: '010', name: 'Charizard ex', set: { id: 'A2b', name: 'Shining Revelry' } },
};
async function fakeFetch(url) {
  const u = new URL(url);
  const json = (body, status = 200) => ({ ok: status < 400, status, json: async () => body });
  const m = u.pathname.match(/\/v2\/en\/cards\/(.+)$/);
  if (m) return CARDS[decodeURIComponent(m[1])] ? json(CARDS[decodeURIComponent(m[1])]) : json({}, 404);
  if (u.pathname.endsWith('/v2/en/cards')) {
    let name = (u.searchParams.get('name') || '').toLowerCase();
    const exact = name.startsWith('eq:'); if (exact) name = name.slice(3);
    const local = u.searchParams.get('localId');
    const list = Object.values(CARDS).filter((c) => (exact ? c.name.toLowerCase() === name : c.name.toLowerCase().includes(name))
      && (!local || c.localId.replace(/^0+/, '').includes(local.replace(/^0+/, ''))));
    return json(list.map((c) => ({ id: c.id, localId: c.localId, name: c.name, image: c.image })));
  }
  return json({}, 404);
}
const fakeClientThrows = { on: false };
const fakeClient = () => ({
  beta: { messages: { create: async (params) => { aiCalls.push(params); if (fakeClientThrows.on) throw new Error('network down'); return aiReply; } } },
  messages: { create: async (params) => { aiCalls.push(params); return aiReply; } },
});

async function call(method, url, body) {
  const res = await fetch(base + url, {
    method,
    headers: { 'content-type': 'application/json', 'x-requested-with': 'cardshop', cookie },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json; try { json = JSON.parse(text); } catch { json = text; }
  return { status: res.status, body: json };
}

// 1x1 white JPEG
const JPEG = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=';

before(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cardshop-x-'));
  delete process.env.ANTHROPIC_API_KEY;
  env = await startApp({ fetchImpl: fakeFetch, aiClientFactory: fakeClient, aiKey: 'sk-ant-test-platform' });
  base = env.base;
  cookie = (await signUp(base, 'owner@example.com')).cookie();
});
after(() => { env.stop(); fs.rmSync(tmp, { recursive: true, force: true }); });

test('photo upload, fetch, and junk rejected', async () => {
  const up = await call('POST', '/api/photos', { data: JPEG });
  assert.equal(up.status, 201);
  assert.match(up.body.url, /^\/api\/photos\/[a-f0-9]{32}\.jpg$/);
  const got = await fetch(base + up.body.url, { headers: { cookie } });
  assert.equal(got.status, 200);
  const anon = await fetch(base + up.body.url);
  assert.equal(anon.status, 401, 'photos need sign-in');
  const bad = await call('POST', '/api/photos', { data: 'data:image/jpeg;base64,' + Buffer.from('not an image at all, just text....................................................................................').toString('base64') });
  assert.equal(bad.status, 400);
  const trav = await fetch(base + '/api/photos/..%2F..%2Fetc%2Fpasswd', { headers: { cookie } });
  assert.equal(trav.status, 404);
});

test('catalog search and card detail (digital Pocket cards hidden)', async () => {
  const r = await call('GET', '/api/catalog/search?q=charizard');
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.map((c) => c.id), ['sv03-125']);
  const c = r.body[0];
  assert.equal(c.marketCents, 563);
  assert.equal(c.setTotal, 197);
  assert.equal(c.image, 'https://assets.tcgdex.net/en/sv/sv03/125/high.webp');
  const d = await call('GET', '/api/catalog/card/sv03-125');
  assert.equal(d.body.mine.inStock, 0);
  assert.equal(d.body.cardmarket.trendCents, 398);
});

const CARD = (o = {}) => ({ name: 'Charizard ex', set_name: 'Obsidian Flames', card_number: '125/197', category: 'card', variant: 'holo', is_graded: false, grading_company: '', grade: '', condition_guess: 'NM', language: 'English', confidence: 'high', notes: '', ...o });

test('AI identify with shop credits: charges 3, refunds failures and empty photos, not a P&L expense', async () => {
  const photo = (await call('POST', '/api/photos', { data: JPEG })).body.url;
  let st = (await call('GET', '/api/ai/status')).body;
  assert.equal(st.shopAi, true);
  assert.equal(st.balance, 100, 'welcome credits');
  assert.equal(st.prices.identify, 3);
  assert.ok(!JSON.stringify(st).includes('sk-'), 'no key ever sent to the browser');

  aiReply = {
    model: 'claude-opus-5-5', stop_reason: 'end_turn', usage: { input_tokens: 1600, output_tokens: 400 },
    content: [{ type: 'text', text: JSON.stringify({ cards: [CARD(), CARD({ name: 'Pikachu', set_name: 'Base Set', card_number: '58/102', variant: 'normal', condition_guess: 'LP', confidence: 'medium', notes: 'edge wear' })] }) }],
  };
  let r = await call('POST', '/api/ai/identify', { photo });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.cards.length, 2);
  assert.equal(r.body.cards[0].matches[0].id, 'sv03-125');
  assert.equal(r.body.cards[1].matches[0].id, 'base1-58');
  assert.equal(r.body.credits, 3);
  assert.equal(r.body.balance, 97);
  const sent = aiCalls.at(-1);
  assert.equal(sent.model, 'claude-opus-5-5');
  assert.equal(sent.output_config.format.type, 'json_schema');
  assert.equal(sent.messages[0].content[0].source.media_type, 'image/jpeg');
  // what the AI cost us: 1600 * $4/M + 400 * $20/M = $0.0144 (admin only)
  assert.equal(costMicro('claude-opus-5-5', { input_tokens: 1600, output_tokens: 400 }), 14400);
  assert.equal(env.app.locals.g.prepare("SELECT cost_micro FROM credit_ledger WHERE kind = 'use' ORDER BY id DESC").get().cost_micro, 14400);

  // Spending credits isn't a new expense: buying them is (see billing tests).
  const month = new Date().toISOString().slice(0, 7);
  const sum = (await call('GET', `/api/summary?from=${month}-01&to=${month}-31`)).body;
  assert.equal(sum.aiCents, 0);

  // Refusal → 422 and the credits come back
  aiReply = { model: 'claude-opus-5-5', stop_reason: 'refusal', usage: { input_tokens: 10, output_tokens: 0 }, content: [] };
  r = await call('POST', '/api/ai/identify', { photo });
  assert.equal(r.status, 422);
  // No cards found → nothing charged
  aiReply = { model: 'claude-opus-5-5', stop_reason: 'end_turn', usage: { input_tokens: 10, output_tokens: 5 }, content: [{ type: 'text', text: '{"cards":[]}' }] };
  r = await call('POST', '/api/ai/identify', { photo });
  assert.equal(r.status, 200);
  assert.equal(r.body.credits, 0);
  // Provider down → 502, refunded
  const saved = fakeClientThrows.on; fakeClientThrows.on = true;
  r = await call('POST', '/api/ai/identify', { photo });
  fakeClientThrows.on = saved;
  assert.equal(r.status, 502);
  assert.match(r.body.error, /given back/);
  st = (await call('GET', '/api/ai/status')).body;
  assert.equal(st.balance, 97);
  assert.equal(st.usedThisMonth, 3);
  const usage = (await call('GET', '/api/ai/usage')).body;
  assert.equal(usage.byMonth[0].credits, 3);
});

test('AI identify with the person\'s own AI: no credits, no server AI call, odd fields cleaned up', async () => {
  const photo = (await call('POST', '/api/photos', { data: JPEG })).body.url;
  const before = aiCalls.length;
  const bal = (await call('GET', '/api/ai/status')).body.balance;
  const r = await call('POST', '/api/ai/identify', { photo, own: { provider: 'openai', model: 'gpt-5-mini', cards: [
    CARD({ variant: 'sparkly', confidence: 'very', condition_guess: 7, notes: 'x'.repeat(900) }), { name: '' }, 'junk',
  ] } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(aiCalls.length, before, 'our AI was not called');
  assert.equal(r.body.cards.length, 1);
  assert.equal(r.body.cards[0].ai.variant, 'unknown');
  assert.equal(r.body.cards[0].ai.confidence, 'low');
  assert.equal(r.body.cards[0].ai.condition_guess, 'unknown');
  assert.equal(r.body.cards[0].ai.notes.length, 300);
  assert.equal(r.body.cards[0].matches[0].id, 'sv03-125');
  assert.equal((await call('GET', '/api/ai/status')).body.balance, bal);
  const recent = (await call('GET', '/api/ai/usage')).body.recent[0];
  assert.equal(recent.via, 'own');
  assert.equal(recent.model, 'openai:gpt-5-mini');
  // Unknown provider / failed reading
  assert.equal((await call('POST', '/api/ai/identify', { photo, own: { provider: 'evil', cards: [] } })).status, 400);
  const fail = await call('POST', '/api/ai/identify', { photo, own: { provider: 'gemini', error: 'Your Gemini key was rejected.' } });
  assert.equal(fail.status, 400);
  assert.match(fail.body.error, /Gemini key/);
});

test('lots: value-based split, re-split updates past sale profit', async () => {
  const lot = (await call('POST', '/api/lots', { name: 'Garage sale binder', date: '2026-11-01', vendor: 'Neighbor', total_cost_cents: 10000, method: 'value' })).body;
  assert.ok(lot.id);
  const expenses = (await call('GET', '/api/expenses?category=inventory')).body;
  assert.ok(expenses.some((e) => e.amount_cents === 10000 && e.vendor === 'Neighbor'), 'lot purchase recorded as money spent');

  const add = await call('POST', '/api/items/bulk', { lot_id: lot.id, items: [
    { name: 'Charizard ex', qty: 1, market_cents: 3000, catalog_id: 'sv03-125' },
    { name: 'Pikachu', qty: 1, market_cents: 1000 },
    { name: 'Bulk commons', kind: 'lot', qty: 10, market_cents: 0 },
  ] });
  assert.equal(add.status, 201, JSON.stringify(add.body));
  let detail = (await call('GET', `/api/lots/${lot.id}`)).body;
  const by = Object.fromEntries(detail.items.map((i) => [i.name, i]));
  // weights: 3000, 1000, and unpriced bulk at 1 each (10) -> total 4010
  assert.ok(Math.abs(by['Charizard ex'].cost_cents - 10000 * 3000 / 4010) <= 3, 'Charizard gets ~3000/4010 of the cost');
  assert.ok(by['Bulk commons'].cost_cents <= 5, 'unpriced bulk carries almost none of the cost');
  assert.ok(by['Charizard ex'].cost_cents > by.Pikachu.cost_cents * 2.5, 'pricier cards carry more of the cost');
  const total = detail.items.reduce((a, i) => a + i.cost_cents * i.qty, 0);
  assert.equal(total, 10000, 'lot cost adds up exactly');

  // Sell Charizard, then change the lot price -> sale profit updates
  const sale = (await call('POST', '/api/sales', { date: '2026-11-02', price_cents: 5000, items: [{ item_id: by['Charizard ex'].id, qty: 1 }] })).body;
  const before = sale.cogs_cents;
  await call('PUT', `/api/lots/${lot.id}`, { name: 'Garage sale binder', date: '2026-11-01', vendor: 'Neighbor', total_cost_cents: 20000, method: 'value' });
  const after = (await call('GET', `/api/sales/${sale.id}`)).body;
  assert.ok(Math.abs(after.cogs_cents - 20000 * 3000 / 4010) <= 5, `sale cost follows the lot (${before} -> ${after.cogs_cents})`);
  const exp = (await call('GET', '/api/expenses?category=inventory')).body.find((e) => e.vendor === 'Neighbor');
  assert.equal(exp.amount_cents, 20000, 'purchase expense follows the lot');
  detail = (await call('GET', `/api/lots/${lot.id}`)).body;
  assert.equal(detail.units_sold, 1);
  assert.equal(detail.items.reduce((a, i) => a + i.cost_cents * (i.qty + i.sold_qty), 0), 20000);
});

test('buying cards with the old form creates a lot too', async () => {
  const r = await call('POST', '/api/expenses', { date: '2026-11-03', amount_cents: 1000, vendor: 'Card show', items: [{ name: 'A', qty: 1 }, { name: 'B', qty: 2 }] });
  assert.ok(r.body.lot_id);
  const lot = (await call('GET', `/api/lots/${r.body.lot_id}`)).body;
  assert.equal(lot.items.reduce((a, i) => a + i.cost_cents * i.qty, 0), 1000);
});

test('packs: build from cards, sell, unpack restores stock', async () => {
  const a = (await call('POST', '/api/items', { name: 'Eevee', qty: 5, cost_cents: 100 })).body;
  const b = (await call('POST', '/api/items', { name: 'Vaporeon', qty: 2, cost_cents: 400 })).body;
  const over = await call('POST', '/api/packs', { name: 'Eevee pack', components: [{ item_id: a.id, qty: 6 }] });
  assert.equal(over.status, 400);
  const pack = await call('POST', '/api/packs', { name: 'Eeveelution mystery pack', price_cents: 1500, count: 2, components: [{ item_id: a.id, qty: 2 }, { item_id: b.id, qty: 1 }] });
  assert.equal(pack.status, 201, JSON.stringify(pack.body));
  assert.equal(pack.body.kind, 'pack');
  assert.equal(pack.body.qty, 2);
  assert.equal(pack.body.cost_cents, 2 * 100 + 400);
  assert.equal((await call('GET', `/api/items/${a.id}`)).body.qty, 1);
  assert.equal((await call('GET', `/api/items/${b.id}`)).body.qty, 0);
  const detail = (await call('GET', `/api/items/${pack.body.id}`)).body;
  assert.equal(detail.pack.length, 2);
  // Sell one pack
  const sale = (await call('POST', '/api/sales', { date: '2026-11-04', price_cents: 1500, items: [{ item_id: pack.body.id, qty: 1 }] })).body;
  assert.equal(sale.cogs_cents, 600);
  // Unpack the remaining one -> Eevee +2, Vaporeon +1
  const un = await call('POST', `/api/packs/${pack.body.id}/unpack`);
  assert.equal(un.status, 200);
  assert.equal((await call('GET', `/api/items/${a.id}`)).body.qty, 3);
  assert.equal((await call('GET', `/api/items/${b.id}`)).body.qty, 1);
  assert.equal((await call('GET', `/api/items/${pack.body.id}`)).body.qty, 0, 'sold pack kept for history');
});

test('monthly bills generate expenses once, deleted ones stay deleted', async () => {
  const now = new Date();
  const back = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 2, 1));
  const start = back.toISOString().slice(0, 7);
  const r = await call('POST', '/api/recurring', { vendor: 'Whatnot boost', category: 'ads', amount_cents: 999, day: 1, start_month: start });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  let list = (await call('GET', '/api/expenses?category=ads')).body.filter((e) => e.recurring_id === r.body.id);
  assert.equal(list.length, 3, 'three months so far');
  list = (await call('GET', '/api/expenses?category=ads')).body.filter((e) => e.recurring_id === r.body.id);
  assert.equal(list.length, 3, 'no duplicates on reload');
  await call('DELETE', `/api/expenses/${list[0].id}`);
  list = (await call('GET', '/api/expenses?category=ads')).body.filter((e) => e.recurring_id === r.body.id);
  assert.equal(list.length, 2, 'deleted month not re-added');
});

test('P&L statement and CSV', async () => {
  const p = (await call('GET', '/api/pnl?year=2026')).body;
  assert.equal(p.months.length, 12);
  const nov = p.months.find((m) => m.month === '2026-11');
  assert.equal(nov.netProfit, nov.grossProfit - nov.opexTotal);
  assert.equal(nov.grossProfit, nov.netSales - nov.cogs);
  assert.equal(p.total.sales, p.months.reduce((a, m) => a + m.sales, 0));
  const csv = await fetch(base + '/api/pnl.csv?year=2026', { headers: { cookie } });
  const text = await csv.text();
  assert.match(text, /Net profit/);
  assert.match(text, /2026-11/);
});

test('insights and price refresh', async () => {
  const i = (await call('GET', '/api/insights')).body;
  assert.ok(Array.isArray(i.aged));
  assert.ok('avgDaysToSell' in i);
  // A linked card with an old market price gets refreshed
  const it = (await call('POST', '/api/items', { name: 'Pika', qty: 1, catalog_id: 'base1-58', market_cents: 500, price_cents: 600 })).body;
  const r = (await call('POST', '/api/items/refresh-prices')).body;
  assert.ok(r.updated >= 1);
  assert.equal((await call('GET', `/api/items/${it.id}`)).body.market_cents, 1158);
  const i2 = (await call('GET', '/api/insights')).body;
  assert.ok(i2.underpriced.some((x) => x.id === it.id), 'flags a card priced well under market');
});

test('item photos round-trip and validation', async () => {
  const photo = (await call('POST', '/api/photos', { data: JPEG })).body.url;
  const it = await call('POST', '/api/items', { name: 'Snorlax', photos: [photo] });
  assert.deepEqual(it.body.photos, [photo]);
  const bad = await call('POST', '/api/items', { name: 'X', photos: ['https://evil.example/x.jpg'] });
  assert.equal(bad.status, 400);
});

test('old databases upgrade in place', async () => {
  const file = path.join(tmp, 'old.db');
  const { default: Database } = await import('better-sqlite3');
  const old = new Database(file);
  old.exec(`CREATE TABLE items (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, set_name TEXT NOT NULL DEFAULT '', card_number TEXT NOT NULL DEFAULT '',
    kind TEXT NOT NULL DEFAULT 'single', condition TEXT NOT NULL DEFAULT 'NM', qty INTEGER NOT NULL DEFAULT 1, cost_cents INTEGER NOT NULL DEFAULT 0,
    price_cents INTEGER NOT NULL DEFAULT 0, location TEXT NOT NULL DEFAULT '', image_url TEXT NOT NULL DEFAULT '', notes TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (datetime('now')), updated_at TEXT NOT NULL DEFAULT (datetime('now')));
    CREATE TABLE expenses (id INTEGER PRIMARY KEY AUTOINCREMENT, date TEXT NOT NULL, category TEXT NOT NULL DEFAULT 'other', amount_cents INTEGER NOT NULL,
    vendor TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL DEFAULT (datetime('now')));
    INSERT INTO items (name, qty) VALUES ('Old card', 2);`);
  old.close();
  const upgraded = openDb(file);
  const row = upgraded.prepare('SELECT * FROM items').get();
  assert.equal(row.name, 'Old card');
  assert.equal(row.photos, '[]');
  assert.equal(row.lot_id, null);
  upgraded.close();
});

test('card database down: a friendly 502, not a server error', async () => {
  const down = await startApp({ fetchImpl: async () => { throw new Error('offline'); } });
  try {
    const c = await signUp(down.base, 'offline@example.com');
    const r = await c.call('GET', '/api/catalog/search?q=nothing-cached');
    assert.equal(r.status, 502);
    assert.match(r.body.error, /Couldn't reach the card database/);
    // ...and the same friendly message in the Add cards flow
    const b = (await c.call('POST', '/api/intakes', {})).body;
    const row = await c.call('POST', `/api/intakes/${b.id}/rows`, { catalog_id: 'sv03-125' });
    assert.equal(row.status, 502);
    assert.match(row.body.error, /Couldn't reach the card database/);
  } finally { down.stop(); }
});
