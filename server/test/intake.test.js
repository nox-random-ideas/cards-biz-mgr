import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { startApp, signUp } from './helpers.js';
import { listPrice, variantMarket } from '../intake.js';

const CARDS = {
  'sv03-125': { id: 'sv03-125', localId: '125', name: 'Charizard ex', image: 'https://assets.tcgdex.net/en/sv/sv03/125', rarity: 'Double rare', category: 'Pokemon',
    set: { id: 'sv03', name: 'Obsidian Flames', cardCount: { official: 197 } },
    pricing: { tcgplayer: { holofoil: { productId: 1, marketPrice: 5.63, midPrice: 6 } } } },
  'sv01-010': { id: 'sv01-010', localId: '010', name: 'Pikachu', image: 'https://assets.tcgdex.net/en/sv/sv01/010', rarity: 'Common', category: 'Pokemon',
    set: { id: 'sv01', name: 'Scarlet & Violet', cardCount: { official: 198 } },
    pricing: { tcgplayer: { normal: { productId: 2, marketPrice: 0.25 }, 'reverse-holofoil': { productId: 2, marketPrice: 1.1 } } } },
  'sv02-010': { id: 'sv02-010', localId: '010', name: 'Pikachu', image: 'https://assets.tcgdex.net/en/sv/sv02/010', rarity: 'Common', category: 'Pokemon',
    set: { id: 'sv02', name: 'Paldea Evolved', cardCount: { official: 193 } },
    pricing: { tcgplayer: { normal: { productId: 3, marketPrice: 0.3 } } } },
};
let fetchDelay = 0;
async function fakeFetch(url) {
  if (fetchDelay) await new Promise((r) => setTimeout(r, fetchDelay));
  const u = new URL(url);
  const json = (body, status = 200) => ({ ok: status < 400, status, json: async () => body });
  const m = u.pathname.match(/\/v2\/en\/cards\/(.+)$/);
  if (m) return CARDS[decodeURIComponent(m[1])] ? json(CARDS[decodeURIComponent(m[1])]) : json({}, 404);
  let name = (u.searchParams.get('name') || '').toLowerCase();
  const exact = name.startsWith('eq:'); if (exact) name = name.slice(3);
  const local = u.searchParams.get('localId');
  const list = Object.values(CARDS).filter((c) => (exact ? c.name.toLowerCase() === name : c.name.toLowerCase().includes(name))
    && (!local || c.localId.replace(/^0+/, '') === local.replace(/^0+/, '')));
  return json(list.map((c) => ({ id: c.id, localId: c.localId, name: c.name, image: c.image })));
}
const card = (o) => ({ set_name: '', card_number: '', category: 'card', variant: 'normal', is_graded: false, grading_company: '', grade: '', condition_guess: 'NM', language: 'English', confidence: 'high', notes: '', ...o });
let aiCards = [];
let aiFail = null;
let aiDelay = 0;
const fakeClient = () => {
  const create = async () => {
    if (aiDelay) await new Promise((r) => setTimeout(r, aiDelay));
    if (aiFail) throw aiFail;
    return { model: 'claude-opus-5-5', stop_reason: 'end_turn', usage: { input_tokens: 1000, output_tokens: 200 }, content: [{ type: 'text', text: JSON.stringify({ cards: aiCards }) }] };
  };
  return { beta: { messages: { create } }, messages: { create } };
};
const JPEG = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=';

let env; let u;
before(async () => {
  delete process.env.ANTHROPIC_API_KEY;
  env = await startApp({ fetchImpl: fakeFetch, aiClientFactory: fakeClient, aiKey: 'sk-ant-test-platform', billing: { welcomeCredits: 100000 } });
  u = await signUp(env.base, 'collector@example.com', { shop: 'Intake Shop' });
});
after(() => env.stop());
const photo = async () => (await u.call('POST', '/api/photos', { data: JPEG })).body.url;

test('pricing rules', () => {
  assert.equal(listPrice(563, { listPricePct: 100, listRounding: 'exact' }), 563);
  assert.equal(listPrice(563, { listPricePct: 100, listRounding: 'up99' }), 599);
  assert.equal(listPrice(1200, { listPricePct: 100, listRounding: 'up99' }), 1299);
  assert.equal(listPrice(99, { listPricePct: 100, listRounding: 'up99' }), 99, 'already ends in .99');
  assert.equal(listPrice(599, { listPricePct: 100, listRounding: 'up99' }), 599);
  assert.equal(listPrice(563, { listPricePct: 90, listRounding: 'whole' }), 500);
  assert.equal(listPrice(30, { listPricePct: 100, listRounding: 'whole' }), 100, 'never below $1 when rounding to whole');
  assert.equal(listPrice(null, { listPricePct: 100 }), 0);
});

test('price follows the version the AI saw', () => {
  const pk = { marketCents: 25, marketVariant: 'normal', tcgplayer: { variants: [{ variant: 'normal', marketCents: 25 }, { variant: 'reverse-holofoil', marketCents: 110 }] } };
  assert.deepEqual(variantMarket(pk, 'reverse_holo'), { market: 110, variant: 'reverse-holofoil' });
  assert.deepEqual(variantMarket(pk, 'holo'), { market: 25, variant: 'normal' }, 'no holo price → default');
});

test('scan flow: draft survives, confident cards are ready, unsure ones need a look, duplicates merge', async () => {
  const b = (await u.call('POST', '/api/intakes', { source: 'bought' })).body;
  assert.equal((await u.call('POST', '/api/intakes', {})).body.id, b.id, 'one open batch at a time');
  aiCards = [
    card({ name: 'Charizard ex', set_name: 'Obsidian Flames', card_number: '125/197', variant: 'holo' }),
    card({ name: 'Pikachu', card_number: '010', variant: 'reverse_holo', confidence: 'medium' }),
  ];
  let r = (await u.call('POST', `/api/intakes/${b.id}/photos`, { photo: await photo() })).body;
  assert.equal(r.rows.length, 2);
  const [cz, pk] = r.rows;
  assert.equal(cz.status, 'ready');
  assert.equal(cz.price_cents, 563);
  assert.equal(cz.image_url, 'https://assets.tcgdex.net/en/sv/sv03/125/high.webp');
  assert.equal(pk.status, 'check', 'medium confidence → take a look');
  assert.equal(pk.matches.length, 2, 'two Pikachu 010 candidates offered');
  // Same photo again: quantities go up, no duplicate rows.
  r = (await u.call('POST', `/api/intakes/${b.id}/photos`, { photo: await photo() })).body;
  assert.equal(r.rows.length, 2);
  assert.deepEqual(r.merged.length, 2);
  assert.equal(r.rows.find((x) => x.name === 'Charizard ex').qty, 2);
  // Draft is still there when you come back.
  const cur = (await u.call('GET', '/api/intakes/current')).body;
  assert.equal(cur.id, b.id); assert.equal(cur.rows.length, 2);

  // Can't finish with unsure cards or without a price paid.
  assert.equal((await u.call('POST', `/api/intakes/${b.id}/commit`)).status, 409);
  // Pick the other Pikachu → fields + price refresh, and it becomes ready.
  const other = pk.matches.find((m) => m.id !== pk.catalog_id);
  r = (await u.call('PUT', `/api/intakes/${b.id}/rows/${pk.id}`, { catalog_id: other.id })).body;
  const pk2 = r.rows.find((x) => x.id === pk.id);
  assert.equal(pk2.catalog_id, other.id); assert.equal(pk2.status, 'ready'); assert.equal(pk2.set_name, other.setName);
  // Set my own price → stays even if I change the match again.
  await u.call('PUT', `/api/intakes/${b.id}/rows/${pk.id}`, { price_cents: 300 });
  r = (await u.call('PUT', `/api/intakes/${b.id}/rows/${pk.id}`, { catalog_id: pk.catalog_id })).body;
  assert.equal(r.rows.find((x) => x.id === pk.id).price_cents, 300);
  assert.equal(r.rows.find((x) => x.id === pk.id).price_locked, true);

  assert.match((await u.call('POST', `/api/intakes/${b.id}/commit`)).body.error, /How much did you pay/);
  await u.call('PUT', `/api/intakes/${b.id}`, { cost_cents: 2000, vendor: 'Card show' });
  const done = (await u.call('POST', `/api/intakes/${b.id}/commit`)).body;
  assert.equal(done.units, 4);
  const lot = (await u.call('GET', `/api/lots/${done.lotId}`)).body;
  assert.equal(lot.items.reduce((a, i) => a + i.cost_cents * i.qty, 0), 2000, 'cost split exactly');
  assert.ok(lot.items.every((i) => i.photos.length === 1), 'your photo is kept with each card');
  const exp = (await u.call('GET', '/api/expenses?category=inventory')).body;
  assert.ok(exp.some((e) => e.amount_cents === 2000 && e.vendor === 'Card show'));
  assert.equal((await u.call('GET', '/api/intakes/current')).body, null);
  assert.equal((await u.call('POST', `/api/intakes/${b.id}/commit`)).status, 409, "can't save twice");
  // Next scan of Charizard knows you already have 2.
  const b2 = (await u.call('POST', '/api/intakes', {})).body;
  aiCards = [card({ name: 'Charizard ex', set_name: 'Obsidian Flames', card_number: '125/197', variant: 'holo' })];
  r = (await u.call('POST', `/api/intakes/${b2.id}/photos`, { photo: await photo() })).body;
  assert.equal(r.rows[0].owned, 2);
  await u.call('DELETE', `/api/intakes/${b2.id}`);
});

test('opened sealed product: its cost moves to the pulls', async () => {
  const box = (await u.call('POST', '/api/items', { name: 'Obsidian Flames booster bundle', kind: 'sealed', qty: 2, cost_cents: 3000 })).body;
  const b = (await u.call('POST', '/api/intakes', { source: 'opened' })).body;
  assert.match((await u.call('POST', `/api/intakes/${b.id}/commit`)).body.error, /Add at least one card/);
  await u.call('POST', `/api/intakes/${b.id}/rows`, { catalog_id: 'sv03-125' });
  await u.call('POST', `/api/intakes/${b.id}/rows`, { name: 'Bulk commons', kind: 'lot', qty: 40 });
  assert.match((await u.call('POST', `/api/intakes/${b.id}/commit`)).body.error, /Pick which sealed product/);
  await u.call('PUT', `/api/intakes/${b.id}`, { sealed_item_id: box.id, sealed_qty: 3 });
  assert.match((await u.call('POST', `/api/intakes/${b.id}/commit`)).body.error, /only have 2/);
  await u.call('PUT', `/api/intakes/${b.id}`, { sealed_item_id: box.id, sealed_qty: 1 });
  const done = (await u.call('POST', `/api/intakes/${b.id}/commit`)).body;
  assert.equal((await u.call('GET', `/api/items/${box.id}`)).body.qty, 1, 'one bundle used');
  const lot = (await u.call('GET', `/api/lots/${done.lotId}`)).body;
  assert.equal(lot.total_cost_cents, 3000);
  assert.equal(lot.items.reduce((a, i) => a + i.cost_cents * i.qty, 0), 3000);
  const exp = (await u.call('GET', '/api/expenses?category=inventory')).body;
  assert.ok(!exp.some((e) => e.amount_cents === 3000), 'no double-counted expense');
});

test('AI off or failing: photos are kept as cards to search for', async () => {
  // The person's own AI failed in their browser: the photo is kept to search for.
  const b0 = (await u.call('POST', '/api/intakes', {})).body;
  const r = (await u.call('POST', `/api/intakes/${b0.id}/photos`, { photo: await photo(), own: { provider: 'anthropic', model: 'claude-opus-5-5', error: 'Your Claude key was rejected.' } })).body;
  assert.equal(r.rows.length, 1); assert.equal(r.rows[0].status, 'check'); assert.match(r.warning, /Claude key/);
  assert.equal(r.credits, 0);
  assert.match((await u.call('PUT', `/api/intakes/${b0.id}/rows/${r.rows[0].id}`, { status: 'ready' })).body.error, /name/);
  // ...and when it works, rows are filled from its cards without touching shop credits.
  const before = (await u.call('GET', '/api/ai/status')).body.balance;
  const ok = (await u.call('POST', `/api/intakes/${b0.id}/photos`, { photo: await photo(), own: { provider: 'gemini', model: 'gemini-2.5-flash', cards: [card({ name: 'Charizard ex', set_name: 'Obsidian Flames', card_number: '125/197' })] } })).body;
  assert.equal(ok.rows.length, 2); assert.equal(ok.rows.at(-1).name, 'Charizard ex');
  assert.equal((await u.call('GET', '/api/ai/status')).body.balance, before);
  await u.call('DELETE', `/api/intakes/${b0.id}`);
  aiFail = Object.assign(new Error('boom'), { status: 529 });
  const b2 = (await u.call('POST', '/api/intakes', {})).body;
  const r2 = (await u.call('POST', `/api/intakes/${b2.id}/photos`, { photo: await photo() })).body;
  aiFail = null;
  assert.equal(r2.rows.length, 1); assert.ok(r2.warning);
  await u.call('DELETE', `/api/intakes/${b2.id}`);
});

test('discarding a batch deletes its photos; viewers can\'t add cards', async () => {
  const b = (await u.call('POST', '/api/intakes', {})).body;
  aiCards = [card({ name: 'Charizard ex', set_name: 'Obsidian Flames', card_number: '125/197' })];
  const url = await photo();
  await u.call('POST', `/api/intakes/${b.id}/photos`, { photo: url });
  const file = path.join(env.dir, 'shops', String(u.shopId), 'photos', url.split('/').pop());
  assert.ok(fs.existsSync(file));
  await u.call('DELETE', `/api/intakes/${b.id}`);
  assert.ok(!fs.existsSync(file));
  const inv = (await u.call('POST', '/api/team/invites', { email: 'look@example.com', role: 'viewer' })).body;
  const v = await signUp(env.base, 'look@example.com', { shop: null });
  await v.call('POST', `/api/invites/${inv.token}/accept`);
  assert.equal((await v.call('POST', '/api/intakes', {})).status, 403);
});

test('adding more cards to an existing bulk lot re-splits its cost', async () => {
  const lot = (await u.call('POST', '/api/lots', { name: 'Binder', date: '2026-11-01', total_cost_cents: 1000, method: 'even' })).body;
  await u.call('POST', '/api/items/bulk', { lot_id: lot.id, items: [{ name: 'A', qty: 1 }] });
  const b = (await u.call('POST', '/api/intakes', {})).body;
  await u.call('PUT', `/api/intakes/${b.id}`, { source: 'lot', lot_id: 99999 }).then((r) => assert.equal(r.status, 404));
  const r = (await u.call('PUT', `/api/intakes/${b.id}`, { source: 'lot', lot_id: lot.id })).body;
  assert.equal(r.lot.name, 'Binder');
  await u.call('POST', `/api/intakes/${b.id}/rows`, { name: 'B', qty: 1 });
  const done = (await u.call('POST', `/api/intakes/${b.id}/commit`)).body;
  assert.equal(done.lotId, lot.id);
  const after = (await u.call('GET', `/api/lots/${lot.id}`)).body;
  assert.deepEqual(after.items.map((i) => i.cost_cents).sort(), [500, 500]);
});

// ---------------- Review round 2 regression tests ----------------
test('opening a box that came from a bulk lot does not count its cost twice', async () => {
  const lot = (await u.call('POST', '/api/lots', { name: 'Estate sale', date: '2026-11-01', total_cost_cents: 10000, method: 'value' })).body;
  await u.call('POST', '/api/items/bulk', { lot_id: lot.id, items: [
    { name: 'Booster box', kind: 'sealed', qty: 2, market_cents: 2500 },
    { name: 'Single A', qty: 1, market_cents: 2500 }, { name: 'Single B', qty: 1, market_cents: 2500 },
  ] });
  const box = (await u.call('GET', `/api/lots/${lot.id}`)).body.items.find((i) => i.name === 'Booster box');
  assert.equal(box.cost_cents, 2500);
  const b = (await u.call('POST', '/api/intakes', { source: 'opened' })).body;
  await u.call('PUT', `/api/intakes/${b.id}`, { sealed_item_id: box.id, sealed_qty: 1 });
  await u.call('POST', `/api/intakes/${b.id}/rows`, { name: 'Pull', qty: 10 });
  const done = (await u.call('POST', `/api/intakes/${b.id}/commit`)).body;
  // re-split the original lot (e.g. after an edit) and count all cost carried
  await u.call('PUT', `/api/lots/${lot.id}`, { name: 'Estate sale', date: '2026-11-01', total_cost_cents: 10000, method: 'value' });
  const old = (await u.call('GET', `/api/lots/${lot.id}`)).body;
  const pulls = (await u.call('GET', `/api/lots/${done.lotId}`)).body;
  const onShelf = old.items.reduce((a, i) => a + i.cost_cents * i.qty, 0) + pulls.items.reduce((a, i) => a + i.cost_cents * i.qty, 0);
  assert.equal(onShelf, 10000, 'the shop carries exactly what was paid');
});

test('bulk commons carry their small value, not the chase card\'s', async () => {
  const b = (await u.call('POST', '/api/intakes', { source: 'bought' })).body;
  await u.call('PUT', `/api/intakes/${b.id}`, { cost_cents: 10000 });
  await u.call('POST', `/api/intakes/${b.id}/rows`, { name: 'Chase card', qty: 1, price_cents: 5000 });
  await u.call('POST', `/api/intakes/${b.id}/rows`, { name: 'Bulk', kind: 'lot', qty: 50, price_cents: 5 });
  const done = (await u.call('POST', `/api/intakes/${b.id}/commit`)).body;
  const items = (await u.call('GET', `/api/lots/${done.lotId}`)).body.items;
  const chase = items.find((i) => i.name === 'Chase card'); const bulk = items.find((i) => i.name === 'Bulk');
  assert.ok(chase.cost_cents > 9000, `chase card carries most of the cost (${chase.cost_cents})`);
  assert.ok(bulk.cost_cents <= 20, `bulk stays cheap (${bulk.cost_cents})`);
  assert.equal(chase.cost_cents + bulk.cost_cents * 50, 10000);
});

test('each person has their own batch', async () => {
  const inv = (await u.call('POST', '/api/team/invites', { email: 'helper2@example.com', role: 'helper' })).body;
  const h = await signUp(env.base, 'helper2@example.com', { shop: null });
  await h.call('POST', `/api/invites/${inv.token}/accept`);
  const mine = (await u.call('POST', '/api/intakes', {})).body;
  await u.call('POST', `/api/intakes/${mine.id}/rows`, { name: 'Owner card' });
  const theirs = (await h.call('POST', '/api/intakes', {})).body;
  assert.notEqual(theirs.id, mine.id);
  assert.equal(theirs.rows.length, 0);
  assert.equal((await h.call('DELETE', `/api/intakes/${mine.id}`)).status, 404, "can't discard someone else's batch");
  assert.equal((await h.call('POST', `/api/intakes/${mine.id}/commit`)).status, 404);
  assert.equal((await u.call('GET', '/api/intakes/current')).body.rows.length, 1);
  await u.call('DELETE', `/api/intakes/${mine.id}`);
  await h.call('DELETE', `/api/intakes/${theirs.id}`);
});

test('a batch saved while a photo is being read gives a clear message, not lost cards', async () => {
  const b = (await u.call('POST', '/api/intakes', {})).body;
  await u.call('POST', `/api/intakes/${b.id}/rows`, { name: 'Already here' });
  aiCards = [card({ name: 'Charizard ex', set_name: 'Obsidian Flames', card_number: '125/197' })];
  aiDelay = 300;
  const url = await photo();
  const pending = u.call('POST', `/api/intakes/${b.id}/photos`, { photo: url });
  await new Promise((r) => setTimeout(r, 50));
  assert.equal((await u.call('POST', `/api/intakes/${b.id}/commit`)).status, 200);
  const r = await pending;
  aiDelay = 0;
  assert.equal(r.status, 409);
  assert.match(r.body.error, /saved or discarded while that photo was being read/);
});

// ---------------- Review round 3 regression tests ----------------
test('saving while the card database is still being searched never loses cards silently', async () => {
  const b = (await u.call('POST', '/api/intakes', {})).body;
  await u.call('POST', `/api/intakes/${b.id}/rows`, { name: 'Already here' });
  aiCards = [card({ name: 'Eevee', card_number: '133/165' })]; // not cached yet, so the lookup really waits
  fetchDelay = 250; // slow card database, AI is instant
  const url = await photo();
  const pending = u.call('POST', `/api/intakes/${b.id}/photos`, { photo: url });
  await new Promise((r) => setTimeout(r, 60));
  fetchDelay = 0;
  assert.equal((await u.call('POST', `/api/intakes/${b.id}/commit`)).status, 200);
  const r = await pending;
  assert.equal(r.status, 409);
  const rows = env.app.locals.registry.get(u.shopId).db.prepare('SELECT COUNT(*) AS n FROM intake_rows WHERE intake_id = ?').get(b.id).n;
  assert.equal(rows, 1, 'nothing was written into the finished batch');
});

test('a batch started before batches belonged to people is picked up, not orphaned', async () => {
  const db = env.app.locals.registry.get(u.shopId).db;
  const id = Number(db.prepare("INSERT INTO intakes (date, created_by) VALUES ('2026-11-01', NULL)").run().lastInsertRowid);
  db.prepare("INSERT INTO intake_rows (intake_id, name) VALUES (?, 'Old draft card')").run(id);
  const cur = (await u.call('GET', '/api/intakes/current')).body;
  assert.equal(cur.id, id);
  assert.equal(cur.rows[0].name, 'Old draft card');
  assert.equal((await u.call('DELETE', `/api/intakes/${id}`)).status, 200, 'and can be discarded');
});
