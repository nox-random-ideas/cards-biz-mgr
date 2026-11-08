import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../db.js';
import { createApp } from '../index.js';

let server; let base; let cookie = ''; let db;

async function call(method, url, body, { auth = true, csrf = true } = {}) {
  const headers = { 'content-type': 'application/json' };
  if (csrf) headers['x-requested-with'] = 'cardshop';
  if (auth && cookie) headers.cookie = cookie;
  const res = await fetch(base + url, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  let json; try { json = JSON.parse(text); } catch { json = text; }
  return { status: res.status, body: json, headers: res.headers };
}

before(async () => {
  process.env.ALLOWED_EMAILS = 'kid@example.com';
  db = openDb(':memory:');
  const app = createApp({ db, devLogin: true, googleClientId: 'test-client', secret: 'test-secret' });
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

test('API requires sign-in', async () => {
  const r = await call('GET', '/api/items', null, { auth: false });
  assert.equal(r.status, 401);
  const me = await call('GET', '/api/me', null, { auth: false });
  assert.equal(me.body.user, null);
});

test('google login rejects bad tokens', async () => {
  const r = await call('POST', '/api/auth/google', { credential: 'not-a-token' }, { auth: false });
  assert.equal(r.status, 401);
});

test('dev login sets a session cookie', async () => {
  const r = await call('POST', '/api/auth/dev', {}, { auth: false });
  assert.equal(r.status, 200);
  cookie = r.headers.get('set-cookie').split(';')[0];
  const me = await call('GET', '/api/me');
  assert.equal(me.body.user.email, 'dev@example.com');
});

test('tampered cookie is rejected', async () => {
  const bad = cookie.slice(0, -2) + 'xx';
  const res = await fetch(base + '/api/items', { headers: { cookie: bad } });
  assert.equal(res.status, 401);
});

test('writes without the CSRF header are blocked', async () => {
  const r = await call('POST', '/api/items', { name: 'X' }, { csrf: false });
  assert.equal(r.status, 403);
});

test('inventory, sales and stock stay in sync', async () => {
  const card = (await call('POST', '/api/items', { name: 'Charizard ex', set_name: 'Obsidian Flames', qty: 3, cost_cents: 1000, price_cents: 2500 })).body;
  assert.equal(card.qty, 3);

  const bad = await call('POST', '/api/items', { name: '' });
  assert.equal(bad.status, 400);

  // Sell 2
  const sale = await call('POST', '/api/sales', {
    date: '2026-11-01', platform: 'whatnot', price_cents: 6000, fees_cents: 684, shipping_charged_cents: 0, shipping_cost_cents: 0,
    items: [{ item_id: card.id, qty: 2 }],
  });
  assert.equal(sale.status, 201, JSON.stringify(sale.body));
  assert.equal(sale.body.cogs_cents, 2000);
  assert.equal(sale.body.net_cents, 6000 - 684);
  assert.equal(sale.body.profit_cents, 6000 - 684 - 2000);
  assert.equal(sale.body.title, '2× Charizard ex');
  let item = (await call('GET', `/api/items/${card.id}`)).body;
  assert.equal(item.qty, 1);

  // Can't oversell
  const over = await call('POST', '/api/sales', { date: '2026-11-01', price_cents: 100, items: [{ item_id: card.id, qty: 5 }] });
  assert.equal(over.status, 400);
  assert.match(over.body.error, /Only 1/);
  item = (await call('GET', `/api/items/${card.id}`)).body;
  assert.equal(item.qty, 1, 'failed sale must not change stock');

  // Edit sale down to 1 card -> stock goes back to 2
  const edit = await call('PUT', `/api/sales/${sale.body.id}`, {
    date: '2026-11-01', platform: 'whatnot', price_cents: 3000, fees_cents: 300, items: [{ item_id: card.id, qty: 1 }],
  });
  assert.equal(edit.status, 200, JSON.stringify(edit.body));
  item = (await call('GET', `/api/items/${card.id}`)).body;
  assert.equal(item.qty, 2);

  // Delete the sale -> all 3 back
  await call('DELETE', `/api/sales/${sale.body.id}`);
  item = (await call('GET', `/api/items/${card.id}`)).body;
  assert.equal(item.qty, 3);
});

test('free-text sale (no inventory) with manual cost', async () => {
  const s = await call('POST', '/api/sales', { date: '2026-11-02', price_cents: 1500, items: [{ name: 'Mystery pack', qty: 1, unit_cost_cents: 500 }] });
  assert.equal(s.status, 201);
  assert.equal(s.body.profit_cents, 1000);
});

test('buying cards creates expense + inventory in one go', async () => {
  const r = await call('POST', '/api/expenses', {
    date: '2026-11-03', category: 'other', amount_cents: 4000, vendor: 'Card show',
    items: [{ name: 'Pikachu VMAX', qty: 2, cost_cents: 1500 }, { name: 'Bulk lot', kind: 'lot', qty: 1, cost_cents: 1000 }],
  });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(r.body.category, 'inventory');
  assert.equal(r.body.items_added, 2);
  const items = (await call('GET', '/api/items?q=pikachu')).body;
  assert.equal(items.length, 1);
  assert.equal(items[0].qty, 2);
});

test('summary math adds up', async () => {
  await call('POST', '/api/expenses', { date: '2026-11-04', category: 'supplies', amount_cents: 800, vendor: 'Sleeves' });
  await call('PUT', '/api/settings', { startingCashCents: 10000 });
  const s = (await call('GET', '/api/summary?from=2026-11-01&to=2026-11-30')).body;
  // Sales in Nov: only the 15.00 mystery pack (Charizard sale deleted)
  assert.equal(s.sales.count, 1);
  assert.equal(s.moneyIn, 1500);
  assert.equal(s.cogs, 500);
  assert.equal(s.expenses.inventory, 4000);
  assert.equal(s.expenses.supplies, 800);
  assert.equal(s.operating, 800);
  assert.equal(s.profit, 1500 - 500 - 800);
  assert.equal(s.cashBalance, 10000 + 1500 - 4000 - 800);
  // inventory: charizard 3 @10 + the $40 purchase split evenly over 3 cards (exactly $40)
  assert.equal(s.inventory.cost, 3000 + 4000);
  assert.ok(Array.isArray(s.chart) && s.chart.length > 0);
});

test('shows: default checklist, linked sales, delete keeps sales', async () => {
  const show = (await call('POST', '/api/shows', { title: 'Friday night rips', date: '2026-11-20' })).body;
  assert.ok(show.checklist.length > 3);
  assert.equal(show.checklist[0].done, false);
  const sale = (await call('POST', '/api/sales', { date: '2026-11-20', show_id: show.id, price_cents: 2000, fees_cents: 200, items: [{ name: 'Slab', qty: 1, unit_cost_cents: 1000 }] })).body;
  const s2 = (await call('GET', `/api/shows/${show.id}`)).body;
  assert.equal(s2.sales_count, 1);
  assert.equal(s2.profit_cents, 800);
  await call('DELETE', `/api/shows/${show.id}`);
  const after = (await call('GET', `/api/sales/${sale.id}`)).body;
  assert.equal(after.show_id, null);
});

test('sales import skips duplicates', async () => {
  const rows = [
    { date: '2026-10-01', title: 'Umbreon', price_cents: 5000, fees_cents: 500, external_id: 'A1' },
    { date: '2026-10-02', title: 'Espeon', price_cents: 3000, fees_cents: 300, external_id: 'A2' },
  ];
  const r1 = (await call('POST', '/api/sales/import', { rows })).body;
  assert.deepEqual(r1, { imported: 2, skipped: 0 });
  const r2 = (await call('POST', '/api/sales/import', { rows })).body;
  assert.deepEqual(r2, { imported: 0, skipped: 2 });
  const bad = await call('POST', '/api/sales/import', { rows: [{ date: 'nope', price_cents: 1 }] });
  assert.equal(bad.status, 400);
});

test('channel stats: one entry per channel per day', async () => {
  await call('POST', '/api/channels', { date: '2026-11-05', channel: 'whatnot', followers: 100 });
  await call('POST', '/api/channels', { date: '2026-11-05', channel: 'whatnot', followers: 120 });
  const all = (await call('GET', '/api/channels')).body;
  assert.equal(all.length, 1);
  assert.equal(all[0].followers, 120);
});

test('CSV export escapes formulas', async () => {
  await call('POST', '/api/expenses', { date: '2026-11-06', category: 'other', amount_cents: 100, vendor: '=HYPERLINK("x")' });
  const res = await fetch(base + '/api/export/expenses', { headers: { cookie } });
  const text = await res.text();
  assert.ok(text.includes(`"'=HYPERLINK(""x"")"`));
});

test('settings: allowed emails grant access', async () => {
  const r = await call('PUT', '/api/settings', { extraEmails: ['Mom@Example.com'] });
  assert.deepEqual(r.body.extraEmails, ['mom@example.com']);
  const bad = await call('PUT', '/api/settings', { extraEmails: ['not-an-email'] });
  assert.equal(bad.status, 400);
});
