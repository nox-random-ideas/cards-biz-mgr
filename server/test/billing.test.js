import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openDb } from '../db.js';
import { openGlobal } from '../platform.js';
import { createAi } from '../ai.js';
import { createBilling, normalizeBilling } from '../billing.js';
import { startApp, signUp } from './helpers.js';

const JPEG = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=';
const CARD = { name: 'Pikachu', set_name: '', card_number: '', category: 'other', variant: 'normal', is_graded: false, grading_company: '', grade: '', condition_guess: 'NM', language: 'English', confidence: 'high', notes: '' };
let delayMs = 0;
let calls = 0;
const fakeClient = () => ({
  beta: { messages: { create: async () => {
    calls++;
    if (delayMs) await new Promise((r) => setTimeout(r, delayMs));
    return { model: 'claude-opus-5-5', stop_reason: 'end_turn', usage: { input_tokens: 1000, output_tokens: 100 }, content: [{ type: 'text', text: JSON.stringify({ cards: [CARD] }) }] };
  } } },
});
const fetchImpl = async () => ({ ok: true, status: 200, json: async () => [] });

let env; let owner; let admin;
const photo = async (c) => (await c.call('POST', '/api/photos', { data: JPEG })).body.url;
const status = async (c) => (await c.call('GET', '/api/ai/status')).body;

before(async () => {
  delete process.env.ANTHROPIC_API_KEY;
  env = await startApp({ fetchImpl, aiClientFactory: fakeClient, aiKey: 'sk-ant-test-platform', platformAdmins: ['admin@example.com', 'teen@example.com'], billing: { welcomeCredits: 10, prices: { identify: 3 } } });
  owner = await signUp(env.base, 'owner@example.com', { shop: 'Owner Shop' });
  admin = await signUp(env.base, 'admin@example.com', { shop: null });
});
after(() => env.stop());

test('welcome credits: once per person, not per shop', async () => {
  assert.equal((await status(owner)).balance, 10);
  const r = await owner.call('POST', '/api/shops', { name: 'Second Shop' });
  assert.equal(r.status, 201);
  assert.equal((await status(owner)).balance, 0, 'second shop starts empty');
  await owner.call('POST', `/api/shops/${owner.shopId}/select`);
  assert.equal((await status(owner)).balance, 10);
  const led = (await status(owner)).ledger;
  assert.equal(led[0].kind, 'welcome');
});

test('running out: charge needs the full price, the photo is kept, nothing goes negative', async () => {
  const c = await signUp(env.base, 'broke@example.com', { shop: 'Broke Shop' }); // 10 credits = 3 photos
  const p = await photo(c);
  for (let i = 0; i < 3; i++) assert.equal((await c.call('POST', '/api/ai/identify', { photo: p })).status, 200);
  assert.equal((await status(c)).balance, 1);
  const r = await c.call('POST', '/api/ai/identify', { photo: p });
  assert.equal(r.status, 402);
  assert.match(r.body.error, /Out of AI credits/);
  const b = (await c.call('POST', '/api/intakes', {})).body;
  const add = (await c.call('POST', `/api/intakes/${b.id}/photos`, { photo: p })).body;
  assert.equal(add.rows.length, 1);
  assert.equal(add.rows[0].status, 'check');
  assert.match(add.warning, /Out of AI credits/);
  assert.equal((await status(c)).balance, 1);
});

test('many photos at once never spend more credits than the shop has', async () => {
  const c = await signUp(env.base, 'race@example.com', { shop: 'Race Shop' }); // 10 credits
  const p = await photo(c);
  delayMs = 40; calls = 0;
  const out = await Promise.all(Array.from({ length: 8 }, () => c.call('POST', '/api/ai/identify', { photo: p })));
  delayMs = 0;
  assert.equal(out.filter((r) => r.status === 200).length, 3);
  assert.equal(out.filter((r) => r.status === 402).length, 5);
  assert.equal(calls, 3, 'the AI was only called for paid photos');
  const st = await status(c);
  assert.equal(st.balance, 1);
  assert.equal(env.app.locals.g.prepare('SELECT SUM(delta) AS s FROM credit_ledger WHERE shop_id = ?').get(c.shopId).s, 1, 'ledger adds up to the balance');
});

test('buying credits: only the owner asks, one request at a time, admin approves once, counted as an expense', async () => {
  const shopId = owner.shopId;
  // a helper and a manager can't buy
  for (const role of ['helper', 'manager']) {
    const inv = (await owner.call('POST', '/api/team/invites', { email: `${role}@example.com`, role })).body;
    const m = await signUp(env.base, `${role}@example.com`, { shop: null });
    await m.call('POST', `/api/invites/${inv.token}/accept`);
    assert.equal((await m.call('POST', '/api/billing/requests', { pack: 'small' })).status, 403, role);
    assert.equal((await status(m)).balance, 10, `${role} can see the balance`);
  }
  assert.equal((await owner.call('POST', '/api/billing/requests', { pack: 'gold' })).status, 400);
  let r = await owner.call('POST', '/api/billing/requests', { pack: 'small' });
  assert.equal(r.status, 201);
  assert.equal(r.body.pending.credits, 500);
  assert.equal(r.body.pending.price_cents, 500);
  assert.equal((await owner.call('POST', '/api/billing/requests', { pack: 'large' })).status, 409);
  r = await owner.call('DELETE', `/api/billing/requests/${r.body.pending.id}`);
  assert.equal(r.status, 200);
  assert.equal(r.body.pending, null);
  r = await owner.call('POST', '/api/billing/requests', { pack: 'medium' });
  const reqId = r.body.pending.id;

  // only the platform admin sees the admin page
  assert.equal((await owner.call('GET', '/api/admin/billing')).status, 404);
  assert.equal((await owner.call('POST', `/api/admin/requests/${reqId}/approve`)).status, 404);
  assert.equal((await owner.call('GET', '/api/me')).body.user.platformAdmin, false);
  assert.equal((await admin.call('GET', '/api/me')).body.user.platformAdmin, true);
  const view = (await admin.call('GET', '/api/admin/billing')).body;
  assert.equal(view.requests.length, 1);
  assert.equal(view.requests[0].requested_by, 'owner@example.com');

  r = await admin.call('POST', `/api/admin/requests/${reqId}/approve`, { note: 'paid by Venmo' });
  assert.equal(r.status, 200);
  assert.equal((await admin.call('POST', `/api/admin/requests/${reqId}/approve`)).status, 409, 'no double credit');
  assert.equal((await admin.call('POST', `/api/admin/requests/${reqId}/decline`)).status, 409);
  const st = await status(owner);
  assert.equal(st.balance, 1010);
  assert.equal(st.ledger[0].kind, 'purchase');
  assert.equal(st.pending, null);
  // $10.00 paid shows up as an AI expense in this shop's numbers, exactly
  const month = new Date().toISOString().slice(0, 7);
  const sum = (await owner.call('GET', `/api/summary?from=${month}-01&to=${month}-31`)).body;
  assert.equal(sum.aiCents, 1000);
  // a cancelled request can't be approved
  r = await owner.call('POST', '/api/billing/requests', { pack: 'small' });
  await owner.call('DELETE', `/api/billing/requests/${r.body.pending.id}`);
  assert.equal((await admin.call('POST', `/api/admin/requests/${r.body.pending.id}/approve`)).status, 409);
  assert.equal((await status(owner)).balance, 1010);
  void shopId;
});

test('admin adjustments: free credits, removals, never below zero', async () => {
  const sid = owner.shopId;
  assert.equal((await admin.call('POST', `/api/admin/shops/${sid}/credits`, { credits: 0 })).status, 400);
  assert.equal((await admin.call('POST', `/api/admin/shops/${sid}/credits`, { credits: 2.5 })).status, 400);
  assert.equal((await admin.call('POST', `/api/admin/shops/9999/credits`, { credits: 5 })).status, 404);
  assert.equal((await admin.call('POST', `/api/admin/shops/${sid}/credits`, { credits: 50, note: 'sorry for the outage' })).status, 200);
  assert.equal((await status(owner)).balance, 1060);
  const r = await admin.call('POST', `/api/admin/shops/${sid}/credits`, { credits: -5000 });
  assert.equal(r.status, 402);
  assert.equal((await status(owner)).balance, 1060);
  assert.equal((await admin.call('POST', `/api/admin/shops/${sid}/credits`, { credits: -60 })).status, 200);
  assert.equal((await status(owner)).balance, 1000);
  // free credits are not an expense for the shop
  const month = new Date().toISOString().slice(0, 7);
  assert.equal((await owner.call('GET', `/api/summary?from=${month}-01&to=${month}-31`)).body.aiCents, 1000);
  // shops can't reach admin routes even with tricks
  assert.equal((await owner.call('POST', `/api/admin/shops/${sid}/credits`, { credits: 100 })).status, 404);
  assert.equal((await owner.call('POST', `/api/Admin/Shops/${sid}/credits/`, { credits: 100 })).status, 404);
});

test('no platform AI: clear message, photos still saved, no credits touched', async () => {
  const e2 = await startApp({ fetchImpl, aiClientFactory: fakeClient, aiKey: '', billing: { welcomeCredits: 10 } });
  try {
    const c = await signUp(e2.base, 'nokey@example.com', { shop: 'No Key' });
    const st = await status(c);
    assert.equal(st.shopAi, false);
    const p = await photo(c);
    const r = await c.call('POST', '/api/ai/identify', { photo: p });
    assert.equal(r.status, 503);
    assert.match(r.body.error, /own AI/);
    const b = (await c.call('POST', '/api/intakes', {})).body;
    const add = (await c.call('POST', `/api/intakes/${b.id}/photos`, { photo: p })).body;
    assert.equal(add.rows[0].status, 'check');
    assert.match(add.warning, /search for this card/);
    assert.equal((await status(c)).balance, 10);
  } finally { e2.stop(); }
});

test('ledger unit rules: refund once, deleted shop cleans up, old stored keys are removed', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cardshop-b-'));
  try {
    const g = openGlobal(dir);
    g.prepare("INSERT INTO users (email) VALUES ('a@x.com')").run();
    g.prepare("INSERT INTO shops (name) VALUES ('S')").run();
    g.prepare("INSERT INTO memberships (shop_id, user_id, role) VALUES (1, 1, 'owner')").run();
    const b = createBilling({ g, config: { welcomeCredits: 7 } });
    assert.equal(b.balance(1), 7, 'existing shops get the welcome credits on upgrade');
    createBilling({ g, config: { welcomeCredits: 7 } });
    assert.equal(b.balance(1), 7, 'only once');
    const use = b.charge({ shopId: 1, userId: 1, feature: 'identify' });
    assert.equal(b.balance(1), 4);
    b.refund(use.id); b.refund(use.id);
    assert.equal(b.balance(1), 7, 'a refund only happens once');
    assert.equal(b.refund(99999), null);
    const use2 = b.charge({ shopId: 1, userId: 1, feature: 'identify' });
    g.prepare('DELETE FROM shops WHERE id = 1').run();
    assert.equal(g.prepare('SELECT COUNT(*) AS n FROM credit_ledger').get().n, 4, 'records outlive the shop');
    assert.equal(b.refund(use2.id), null, 'no refunds into a deleted shop');
    g.close();

    const db = openDb(path.join(dir, 'shop.db'));
    db.prepare("INSERT INTO secrets (key, value) VALUES ('anthropic_api_key', 'sk-ant-old')").run();
    createAi({ db, platformKey: '', billing: b, shopId: 1 });
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM secrets').get().n, 0);
    db.close();

    const n = normalizeBilling({ prices: { identify: -1 }, packs: [{ id: 'x', credits: 0, priceCents: 5 }], welcomeCredits: 2.5 });
    assert.equal(n.prices.identify, 3);
    assert.equal(n.packs.length, 3);
    assert.equal(n.welcomeCredits, 100);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('review fixes: no welcome credits after delete + re-sign-up; payments survive shop deletion; teen never admin; no buying without an admin', async () => {
  // 1) delete account and come back with the same email → no second welcome
  let c = await signUp(env.base, 'farmer@example.com', { shop: 'Farm 1' });
  assert.equal((await status(c)).balance, 10);
  assert.equal((await c.call('DELETE', '/api/account', { confirm: 'DELETE' })).status, 200);
  c = await signUp(env.base, 'FARMER@example.com', { shop: 'Farm 2' });
  assert.equal((await status(c)).balance, 0);

  // 2) an approved payment stays on the books after the shop is deleted
  const p = await signUp(env.base, 'payer@example.com', { shop: 'Payer' });
  const req = (await p.call('POST', '/api/billing/requests', { pack: 'small' })).body.pending;
  const paidBefore = (await admin.call('GET', '/api/admin/billing')).body.totals.paid_cents;
  assert.equal((await admin.call('POST', `/api/admin/requests/${req.id}/approve`)).status, 200);
  assert.equal((await p.call('DELETE', '/api/shops/current', { confirm: 'Payer' })).status, 200);
  const after = (await admin.call('GET', '/api/admin/billing')).body;
  assert.equal(after.totals.paid_cents, paidBefore + 500);
  assert.ok(!after.shops.some((s) => s.name === 'Payer'), 'deleted shop not listed');
  assert.ok(env.app.locals.g.prepare("SELECT 1 FROM credit_requests WHERE id = ? AND status = 'approved'").get(req.id));

  // 3) a teen whose email is on the admin list is still not an admin
  const teen = await signUp(env.base, 'teen@example.com', { birth: `${new Date().getFullYear() - 15}-01`, shop: null });
  assert.equal((await teen.call('GET', '/api/me')).body.user.platformAdmin, false);
  assert.equal((await teen.call('GET', '/api/admin/billing')).status, 404);

  // 4) nobody to approve → buying is closed (no request left hanging)
  const e2 = await startApp({ fetchImpl, aiClientFactory: fakeClient, aiKey: 'k', platformAdmins: [] });
  try {
    const o = await signUp(e2.base, 'lonely@example.com', { shop: 'Lonely' });
    assert.equal((await status(o)).canBuy, false);
    const r = await o.call('POST', '/api/billing/requests', { pack: 'small' });
    assert.equal(r.status, 409);
    assert.match(r.body.error, /isn't open yet/);
  } finally { e2.stop(); }
  assert.equal((await status(owner)).canBuy, true);

  // 5) the only listed admin is a teen → still nobody to approve → buying stays closed
  const e3 = await startApp({ fetchImpl, aiClientFactory: fakeClient, aiKey: 'k', platformAdmins: ['kidadmin@example.com'] });
  try {
    await signUp(e3.base, 'kidadmin@example.com', { birth: `${new Date().getFullYear() - 15}-01`, shop: null });
    const o = await signUp(e3.base, 'parent@example.com', { shop: 'Family' });
    assert.equal((await status(o)).canBuy, false);
    assert.equal((await o.call('POST', '/api/billing/requests', { pack: 'small' })).status, 409);
  } finally { e3.stop(); }
});
