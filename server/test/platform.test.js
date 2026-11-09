import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { startApp, client, signUp } from './helpers.js';
import { ageOf, roleAllows, migrateLegacy, openGlobal } from '../platform.js';
import { openDb } from '../db.js';

let env; let base;
before(async () => { env = await startApp(); base = env.base; });
after(() => env.stop());

const JPEG = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=';
const ym = (yearsAgo, monthOffset = 0) => {
  const d = new Date(); d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() - monthOffset); d.setUTCFullYear(d.getUTCFullYear() - yearsAgo);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
};

test('age maths', () => {
  const now = new Date(Date.UTC(2026, 10, 9));
  assert.equal(ageOf('2013-11', now), 13);
  assert.equal(ageOf('2013-12', now), 12, 'birthday month not reached');
  assert.equal(ageOf('2008-11', now), 18);
  assert.equal(ageOf('nope', now), null);
});

test('role rules', () => {
  assert.equal(roleAllows('viewer', 'GET', '/items'), true);
  assert.equal(roleAllows('viewer', 'POST', '/items'), false);
  assert.equal(roleAllows('helper', 'POST', '/sales'), true);
  assert.equal(roleAllows('helper', 'PUT', '/settings'), false);
  assert.equal(roleAllows('helper', 'GET', '/backup'), false);
  assert.equal(roleAllows('manager', 'PUT', '/settings'), true);
  assert.equal(roleAllows('manager', 'POST', '/billing/requests'), false);
  assert.equal(roleAllows('helper', 'DELETE', '/billing/requests/3'), false);
  assert.equal(roleAllows('manager', 'GET', '/ai/status'), true);
  assert.equal(roleAllows('helper', 'POST', '/ai/identify'), true);
  assert.equal(roleAllows('owner', 'POST', '/billing/requests'), true);
  assert.equal(roleAllows('stranger', 'GET', '/items'), false);
});

test('sign-up steps gate the app: profile, then consent', async () => {
  const c = client(base);
  await c.call('POST', '/api/auth/dev', { email: 'new@example.com' });
  let me = (await c.call('GET', '/api/me')).body;
  assert.equal(me.user.needsProfile, true);
  assert.equal(me.user.needsConsent, true);
  assert.equal((await c.call('GET', '/api/items')).body.code, 'NEEDS_PROFILE');
  assert.equal((await c.call('POST', '/api/account/consent', { terms: true, privacy: true })).status, 400, 'profile first');
  assert.equal((await c.call('POST', '/api/account/profile', { name: 'N', birth_ym: '1990-13', country: 'US' })).status, 400);
  assert.equal((await c.call('POST', '/api/account/profile', { name: 'N', birth_ym: '1990-05', country: 'usa' })).status, 400);
  await c.call('POST', '/api/account/profile', { name: 'N', birth_ym: '1990-05', country: 'DE' });
  assert.equal((await c.call('GET', '/api/items')).body.code, 'NEEDS_CONSENT');
  assert.equal((await c.call('POST', '/api/account/consent', { terms: true })).status, 400, 'both boxes');
  await c.call('POST', '/api/account/consent', { terms: true, privacy: true });
  assert.equal((await c.call('GET', '/api/items')).body.code, 'NO_SHOP');
  // birth date can't be changed later to dodge the age rules
  await c.call('POST', '/api/account/profile', { name: 'N2', birth_ym: '2015-01', country: 'DE' });
  me = (await c.call('GET', '/api/me')).body;
  assert.equal(me.user.birth_ym, '1990-05');
  assert.equal(me.user.name, 'N2');
});

test('under 13: blocked and the account is deleted straight away', async () => {
  const c = client(base);
  await c.call('POST', '/api/auth/dev', { email: 'kid10@example.com', name: 'Little Kid' });
  const r = await c.call('POST', '/api/account/profile', { name: 'K', birth_ym: ym(10), country: 'US' });
  assert.equal(r.body.under13, true);
  assert.equal((await c.call('GET', '/api/me')).body.user, null, 'signed out');
  assert.equal(env.app.locals.g.prepare("SELECT COUNT(*) AS n FROM users WHERE email = 'kid10@example.com'").get().n, 0, 'no data kept');
  // someone who turns 13 next month is still 12 today
  const c2 = client(base);
  await c2.call('POST', '/api/auth/dev', { email: 'almost13@example.com' });
  assert.equal((await c2.call('POST', '/api/account/profile', { name: 'A', birth_ym: ym(13, -1), country: 'US' })).body.under13, true);
});

test('shops are fully isolated from each other', async () => {
  const a = await signUp(base, 'alice@example.com', { shop: 'Alice Cards' });
  const b = await signUp(base, 'bob@example.com', { shop: 'Bob Cards' });
  const item = (await a.call('POST', '/api/items', { name: 'Secret Charizard', qty: 1, cost_cents: 999 })).body;
  const photo = (await a.call('POST', '/api/photos', { data: JPEG })).body.url;
  assert.equal((await b.call('GET', '/api/items')).body.length, 0, 'Bob sees nothing of Alice');
  assert.equal((await b.call('GET', `/api/items/${item.id}`)).status, 404);
  assert.equal((await b.call('PUT', `/api/items/${item.id}`, { name: 'hacked' })).status, 404);
  assert.equal((await b.call('DELETE', `/api/items/${item.id}`)).status, 404);
  assert.equal((await b.call('GET', photo)).status, 404, "Bob can't load Alice's photo");
  assert.equal((await b.call('POST', `/api/shops/${a.shopId}/select`)).status, 404, "Bob can't switch into Alice's shop");
  // Forging the shop cookie doesn't help either
  b.jar.set('cbm_shop', String(a.shopId));
  assert.equal((await b.call('GET', '/api/items')).body.length, 0);
  assert.equal((await b.call('GET', '/api/settings')).body.businessName, 'Bob Cards');
  assert.equal((await a.call('GET', `/api/items/${item.id}`)).body.name, 'Secret Charizard');
});

test('invites: only the invited Google account can use them; roles are enforced', async () => {
  const owner = await signUp(base, 'own@example.com', { shop: 'Team Shop' });
  const inv = (await owner.call('POST', '/api/team/invites', { email: 'Helper@Example.com', role: 'helper' })).body;
  assert.ok(inv.token);
  const stranger = await signUp(base, 'stranger@example.com', { shop: null });
  assert.equal((await stranger.call('POST', `/api/invites/${inv.token}/accept`)).body.code, 'WRONG_ACCOUNT');
  const helper = await signUp(base, 'helper@example.com', { shop: null });
  const me = (await helper.call('GET', '/api/me')).body;
  assert.equal(me.invites.length, 1, 'pending invite shows on sign-in');
  assert.equal((await helper.call('POST', `/api/invites/${inv.token}/accept`)).body.status, 'active');
  assert.equal((await helper.call('POST', `/api/invites/${inv.token}/accept`)).status, 410, 'one use only');
  // helper can do daily work...
  assert.equal((await helper.call('POST', '/api/items', { name: 'Eevee' })).status, 201);
  // ...but not settings, exports, keys or team management
  assert.equal((await helper.call('PUT', '/api/settings', { businessName: 'Mine now' })).status, 403);
  assert.equal((await helper.call('GET', '/api/backup')).status, 403);
  assert.equal((await helper.call('GET', '/api/export/sales')).status, 403);
  assert.equal((await helper.call('POST', '/api/team/invites', { email: 'x@example.com', role: 'viewer' })).status, 403);
  // viewer is read-only
  const vInv = (await owner.call('POST', '/api/team/invites', { email: 'viewer@example.com', role: 'viewer' })).body;
  const viewer = await signUp(base, 'viewer@example.com', { shop: null });
  await viewer.call('POST', `/api/invites/${vInv.token}/accept`);
  assert.equal((await viewer.call('GET', '/api/items')).body.length, 1);
  assert.equal((await viewer.call('POST', '/api/items', { name: 'x' })).body.code, 'ROLE');
  // manager rules
  const mInv = (await owner.call('POST', '/api/team/invites', { email: 'mgr@example.com', role: 'manager' })).body;
  const mgr = await signUp(base, 'mgr@example.com', { shop: null });
  await mgr.call('POST', `/api/invites/${mInv.token}/accept`);
  assert.equal((await mgr.call('PUT', '/api/settings', { ownerName: 'M' })).status, 200);
  assert.equal((await mgr.call('POST', '/api/billing/requests', { pack: 'small' })).status, 403);
  assert.equal((await mgr.call('POST', '/api/team/invites', { email: 'm2@example.com', role: 'manager' })).status, 403);
  const team = (await mgr.call('GET', '/api/team')).body;
  const helperId = team.members.find((m) => m.email === 'helper@example.com').id;
  assert.equal((await mgr.call('PUT', `/api/team/members/${helperId}`, { role: 'viewer' })).status, 200);
  const ownerId = team.members.find((m) => m.role === 'owner').id;
  assert.equal((await mgr.call('DELETE', `/api/team/members/${ownerId}`)).status, 403);
  // revoked & expired invites
  const rInv = (await owner.call('POST', '/api/team/invites', { email: 'late@example.com', role: 'viewer' })).body;
  const list = (await owner.call('GET', '/api/team')).body.invites;
  await owner.call('DELETE', `/api/team/invites/${list.find((i) => i.email === 'late@example.com').id}`);
  const late = await signUp(base, 'late@example.com', { shop: null });
  assert.equal((await late.call('POST', `/api/invites/${rInv.token}/accept`)).status, 404);
  const eInv = (await owner.call('POST', '/api/team/invites', { email: 'late@example.com', role: 'viewer' })).body;
  env.app.locals.g.prepare("UPDATE invites SET expires_at = '2000-01-01 00:00:00' WHERE token = ?").run(eInv.token);
  assert.equal((await late.call('POST', `/api/invites/${eInv.token}/accept`)).status, 410);
  // leaving
  assert.equal((await viewer.call('DELETE', `/api/team/members/${(await viewer.call('GET', '/api/me')).body.user.id}`)).status, 200);
  assert.equal((await viewer.call('GET', '/api/items')).body.code, 'NO_SHOP');
  assert.equal((await owner.call('DELETE', `/api/team/members/${ownerId}`)).status, 403, "owner can't leave");
});

test('teens need a parent/guardian; under-18s can never own a shop', async () => {
  const parent = await signUp(base, 'parent@example.com', { shop: 'Family Cards' });
  const teen = await signUp(base, 'teen@example.com', { birth: ym(15), shop: null });
  assert.equal((await teen.call('POST', '/api/shops', { name: 'Mine' })).body.code, 'ADULT_ONLY');
  // invite without guardian confirmation → waits
  const inv = (await parent.call('POST', '/api/team/invites', { email: 'teen@example.com', role: 'manager' })).body;
  assert.equal((await teen.call('POST', `/api/invites/${inv.token}/accept`)).body.status, 'pending_guardian');
  assert.equal((await teen.call('GET', '/api/items')).body.code, 'WAITING_GUARDIAN');
  const team = (await parent.call('GET', '/api/team')).body;
  const teenRow = team.members.find((m) => m.email === 'teen@example.com');
  assert.equal(teenRow.minor, true);
  assert.equal(teenRow.status, 'pending_guardian');
  assert.equal((await parent.call('POST', `/api/team/members/${teenRow.id}/guardian`, {})).status, 400, 'must tick confirm');
  assert.equal((await parent.call('POST', `/api/team/members/${teenRow.id}/guardian`, { confirm: true })).status, 200);
  await teen.call('POST', `/api/shops/${parent.shopId}/select`);
  assert.equal((await teen.call('POST', '/api/items', { name: 'Teen card' })).status, 201);
  // can't hand the shop to a minor
  assert.equal((await parent.call('POST', '/api/team/transfer', { user_id: teenRow.id })).status, 403);
  // invite WITH guardian confirmation → active straight away
  const p2 = await signUp(base, 'parent2@example.com', { shop: 'Shop Two' });
  const teen2 = await signUp(base, 'teen2@example.com', { birth: ym(14), shop: null });
  const inv2 = (await p2.call('POST', '/api/team/invites', { email: 'teen2@example.com', role: 'helper', guardian_confirmed: true })).body;
  assert.equal((await teen2.call('POST', `/api/invites/${inv2.token}/accept`)).body.status, 'active');
  const exp = (await teen2.call('GET', '/api/account/export')).body;
  assert.ok(exp.consents.some((c) => c.kind === 'guardian'), 'guardian consent recorded');
});

test('ownership transfer', async () => {
  const o = await signUp(base, 'o1@example.com', { shop: 'Hand Over' });
  const inv = (await o.call('POST', '/api/team/invites', { email: 'o2@example.com', role: 'manager' })).body;
  const o2 = await signUp(base, 'o2@example.com', { shop: null });
  await o2.call('POST', `/api/invites/${inv.token}/accept`);
  const id2 = (await o2.call('GET', '/api/me')).body.user.id;
  assert.equal((await o.call('POST', '/api/team/transfer', { user_id: id2 })).status, 200);
  assert.equal((await o.call('GET', '/api/me')).body.role, 'manager');
  assert.equal((await o2.call('GET', '/api/me')).body.role, 'owner');
});

test('delete shop, delete account, sign out everywhere', async () => {
  const u = await signUp(base, 'leaver@example.com', { shop: 'Short Lived' });
  await u.call('POST', '/api/items', { name: 'x' });
  const shopDir = path.join(env.dir, 'shops', String(u.shopId));
  assert.ok(fs.existsSync(shopDir));
  assert.equal((await u.call('DELETE', '/api/shops/current', { confirm: 'wrong' })).status, 400);
  assert.equal((await u.call('DELETE', '/api/shops/current', { confirm: 'Short Lived' })).status, 200);
  assert.ok(!fs.existsSync(shopDir), 'shop files are gone');

  // can't delete account while owning a shop others use
  const own = await signUp(base, 'shared@example.com', { shop: 'Shared' });
  const inv = (await own.call('POST', '/api/team/invites', { email: 'member@example.com', role: 'viewer' })).body;
  const mem = await signUp(base, 'member@example.com', { shop: null });
  await mem.call('POST', `/api/invites/${inv.token}/accept`);
  assert.equal((await own.call('DELETE', '/api/account', { confirm: 'DELETE' })).body.code, 'OWNS_SHARED_SHOP');
  assert.equal((await own.call('DELETE', '/api/account', { confirm: 'nope' })).status, 400);

  // member deletes account → gone, session dead
  assert.equal((await mem.call('DELETE', '/api/account', { confirm: 'DELETE' })).status, 200);
  assert.equal((await mem.call('GET', '/api/me')).body.user, null);
  // solo owner deletes account → their shop goes too
  const solo = await signUp(base, 'solo@example.com', { shop: 'Solo' });
  const soloDir = path.join(env.dir, 'shops', String(solo.shopId));
  const sessionCopy = solo.cookie();
  assert.equal((await solo.call('DELETE', '/api/account', { confirm: 'DELETE' })).body.deletedShops, 1);
  assert.ok(!fs.existsSync(soloDir));
  const replay = await fetch(base + '/api/me', { headers: { cookie: sessionCopy } });
  assert.equal((await replay.json()).user, null, 'old cookie no longer works');
  // sign out everywhere
  const multi = await signUp(base, 'multi@example.com', { shop: 'M' });
  const copy = multi.cookie();
  await multi.call('POST', '/api/account/logout-all');
  const r = await fetch(base + '/api/me', { headers: { cookie: copy } });
  assert.equal((await r.json()).user, null);
});

test('my data export', async () => {
  const u = await signUp(base, 'export@example.com', { shop: 'E' });
  const r = (await u.call('GET', '/api/account/export')).body;
  assert.equal(r.profile.email, 'export@example.com');
  assert.ok(!('session_epoch' in r.profile));
  assert.equal(r.consents.filter((c) => c.kind === 'terms').length, 1);
  assert.equal(r.memberships[0].role, 'owner');
});

test('shop limit and adult-only shop creation', async () => {
  const u = await signUp(base, 'many@example.com', { shop: 'S1' });
  for (let i = 2; i <= 5; i++) assert.equal((await u.call('POST', '/api/shops', { name: `S${i}` })).status, 201);
  assert.equal((await u.call('POST', '/api/shops', { name: 'S6' })).status, 400);
  const list = (await u.call('GET', '/api/me')).body.memberships;
  assert.equal(list.length, 5);
  await u.call('POST', `/api/shops/${list[0].shop_id}/select`);
  assert.equal((await u.call('GET', '/api/settings')).body.businessName, list[0].name);
});

test('invite-only sign-up mode', async () => {
  const e2 = await startApp({ signupMode: 'invite', allowedEmails: ['boss@example.com'] });
  try {
    const x = client(e2.base);
    assert.equal((await x.call('POST', '/api/auth/dev', { email: 'random@example.com' })).status, 403);
    const boss = await signUp(e2.base, 'boss@example.com', { shop: 'Boss' });
    await boss.call('POST', '/api/team/invites', { email: 'invited@example.com', role: 'helper' });
    assert.equal((await client(e2.base).call('POST', '/api/auth/dev', { email: 'invited@example.com' })).status, 200);
  } finally { e2.stop(); }
});

test('upgrade from the single-family version keeps all data', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cardshop-legacy-'));
  try {
    const old = openDb(path.join(dir, 'cards.db'));
    old.prepare("INSERT INTO items (name, qty) VALUES ('Legacy Pikachu', 3)").run();
    old.prepare("INSERT INTO settings (key, value) VALUES ('businessName', '\"Old Shop\"')").run();
    old.prepare("INSERT INTO settings (key, value) VALUES ('extraEmails', '[\"kid@example.com\"]')").run();
    old.prepare("INSERT INTO users (email, name) VALUES ('mom@example.com', 'Mom')").run();
    old.close();
    fs.mkdirSync(path.join(dir, 'photos'));
    fs.writeFileSync(path.join(dir, 'photos', 'a'.repeat(32) + '.jpg'), 'x');
    const out = migrateLegacy(dir, ['mom@example.com']);
    assert.equal(out.members, 2);
    assert.equal(migrateLegacy(dir, ['mom@example.com']), null, 'runs only once');
    assert.ok(!fs.existsSync(path.join(dir, 'cards.db')));
    assert.ok(fs.readdirSync(path.join(dir, 'backups')).some((f) => f.startsWith('pre-accounts-')), 'backup kept');
    const g = openGlobal(dir);
    const rows = g.prepare('SELECT u.email, u.name, m.role FROM memberships m JOIN users u ON u.id = m.user_id ORDER BY m.role DESC').all();
    assert.deepEqual(rows.map((r) => [r.email, r.role]), [['mom@example.com', 'owner'], ['kid@example.com', 'manager']]);
    assert.equal(rows[0].name, 'Mom');
    assert.equal(g.prepare('SELECT name FROM shops').get().name, 'Old Shop');
    g.close();
    const shop = new Database(path.join(dir, 'shops', String(out.shopId), 'shop.db'));
    assert.equal(shop.prepare('SELECT name FROM items').get().name, 'Legacy Pikachu');
    shop.close();
    assert.ok(fs.existsSync(path.join(dir, 'shops', String(out.shopId), 'photos', 'a'.repeat(32) + '.jpg')));

    // The migrated owner signs in: must confirm age + terms, then sees the old data.
    const { createApp } = await import('../index.js');
    const app = createApp({ dir, devLogin: true, secret: 's', authRateMax: 10000 });
    const server = await new Promise((r) => { const s = app.listen(0, () => r(s)); });
    try {
      const b = `http://127.0.0.1:${server.address().port}`;
      const mom = client(b);
      await mom.call('POST', '/api/auth/dev', { email: 'mom@example.com' });
      assert.equal((await mom.call('GET', '/api/items')).body.code, 'NEEDS_PROFILE');
      await mom.call('POST', '/api/account/profile', { name: 'Mom', birth_ym: '1980-01', country: 'US' });
      await mom.call('POST', '/api/account/consent', { terms: true, privacy: true });
      assert.equal((await mom.call('GET', '/api/items')).body[0].name, 'Legacy Pikachu');
      // the kid turns out to be 15 → waits for mom to confirm guardianship
      const kid = client(b);
      await kid.call('POST', '/api/auth/dev', { email: 'kid@example.com' });
      await kid.call('POST', '/api/account/profile', { name: 'Kid', birth_ym: ym(15), country: 'US' });
      await kid.call('POST', '/api/account/consent', { terms: true, privacy: true });
      assert.equal((await kid.call('GET', '/api/items')).body.code, 'WAITING_GUARDIAN');
      const kidId = (await mom.call('GET', '/api/team')).body.members.find((m) => m.email === 'kid@example.com').id;
      await mom.call('POST', `/api/team/members/${kidId}/guardian`, { confirm: true });
      assert.equal((await kid.call('GET', '/api/items')).body[0].name, 'Legacy Pikachu');
    } finally { server.close(); app.locals.registry.closeAll(); app.locals.g.close(); }
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('legal info is public', async () => {
  const r = await (await fetch(base + '/api/config')).json();
  assert.ok(r.legal.termsVersion);
  assert.equal(r.signupMode, 'open');
});

test('sign-in attempts are rate limited', async () => {
  const e = await startApp({ authRateMax: 3 });
  try {
    const statuses = [];
    for (let i = 0; i < 4; i++) statuses.push((await client(e.base).call('POST', '/api/auth/dev', { email: `r${i}@example.com` })).status);
    assert.deepEqual(statuses, [200, 200, 200, 429]);
  } finally { e.stop(); }
});

// ---------------- Review round 2 regression tests ----------------
test('role checks can\'t be dodged with upper case or a trailing slash', async () => {
  const owner = await signUp(base, 'r2owner@example.com', { shop: 'R2' });
  const join = async (email, role) => {
    const inv = (await owner.call('POST', '/api/team/invites', { email, role })).body;
    const c = await signUp(base, email, { shop: null });
    await c.call('POST', `/api/invites/${inv.token}/accept`);
    return c;
  };
  const helper = await join('r2helper@example.com', 'helper');
  for (const [m, u] of [['PUT', '/api/Settings'], ['PUT', '/api/settings/'], ['GET', '/api/BACKUP'], ['GET', '/api/Export/sales'], ['GET', '/api/pnl.csv/'], ['POST', '/api/Recurring']]) {
    assert.equal((await helper.call(m, u, m === 'GET' ? undefined : { businessName: 'x' })).status, 403, `${m} ${u}`);
  }
  assert.equal((await owner.call('GET', '/api/settings')).body.businessName, 'R2');
  const mgr = await join('r2mgr@example.com', 'manager');
  assert.equal((await mgr.call('POST', '/api/billing/requests/', { pack: 'small' })).status, 403);
  assert.equal((await mgr.call('POST', '/api/Billing/Requests', { pack: 'small' })).status, 403);
  const viewer = await join('r2viewer@example.com', 'viewer');
  for (const u of ['/api/backup', '/api/export/sales', '/api/pnl.csv']) assert.equal((await viewer.call('GET', u)).status, 403, u);
  assert.equal((await viewer.call('GET', '/api/items')).status, 200);
});

test('settings no longer reveal the server\'s allowed emails', async () => {
  const u = await signUp(base, 'r2s@example.com', { shop: 'R2S' });
  assert.ok(!('ownerEmails' in (await u.call('GET', '/api/settings')).body));
});

test('deleting an account scrubs the email from invites and logs', async () => {
  const o = await signUp(base, 'r2o@example.com', { shop: 'R2O' });
  const inv = (await o.call('POST', '/api/team/invites', { email: 'gone@example.com', role: 'viewer' })).body;
  const gone = await signUp(base, 'gone@example.com', { shop: null });
  await gone.call('POST', `/api/invites/${inv.token}/accept`);
  await gone.call('DELETE', '/api/account', { confirm: 'DELETE' });
  const g = env.app.locals.g;
  assert.equal(g.prepare("SELECT COUNT(*) AS n FROM invites WHERE email = 'gone@example.com'").get().n, 0);
  assert.equal(g.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE detail LIKE '%gone@example.com%'").get().n, 0);
});

async function legacyApp(dir) {
  const { createApp } = await import('../index.js');
  const app = createApp({ dir, devLogin: true, secret: 's', authRateMax: 10000 });
  const server = await new Promise((r) => { const s = app.listen(0, () => r(s)); });
  return { b: `http://127.0.0.1:${server.address().port}`, stop: () => { server.close(); app.locals.registry.closeAll(); app.locals.g.close(); } };
}
function makeLegacy(dir, extra = []) {
  const old = openDb(path.join(dir, 'cards.db'));
  old.prepare("INSERT INTO items (name, qty) VALUES ('Family card', 1)").run();
  old.prepare('INSERT INTO settings (key, value) VALUES (?, ?)').run('extraEmails', JSON.stringify(extra));
  old.close();
}

test('upgrade: if the listed owner is a teen, ownership moves to the parent', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cardshop-teenowner-'));
  try {
    makeLegacy(dir, ['parent@example.com']);
    migrateLegacy(dir, ['teen@example.com']); // teen listed first → becomes owner for now
    const a = await legacyApp(dir);
    try {
      const teen = client(a.b);
      await teen.call('POST', '/api/auth/dev', { email: 'teen@example.com' });
      await teen.call('POST', '/api/account/profile', { name: 'T', birth_ym: ym(15), country: 'US' });
      await teen.call('POST', '/api/account/consent', { terms: true, privacy: true });
      assert.equal((await teen.call('GET', '/api/items')).body.code, 'WAITING_GUARDIAN');
      const parent = client(a.b);
      await parent.call('POST', '/api/auth/dev', { email: 'parent@example.com' });
      await parent.call('POST', '/api/account/profile', { name: 'P', birth_ym: '1980-01', country: 'US' });
      await parent.call('POST', '/api/account/consent', { terms: true, privacy: true });
      const team = (await parent.call('GET', '/api/team')).body;
      assert.equal(team.myRole, 'owner', 'parent is now the owner');
      const teenId = team.members.find((m) => m.email === 'teen@example.com').id;
      assert.equal((await parent.call('POST', `/api/team/members/${teenId}/guardian`, { confirm: true })).status, 200);
      assert.equal((await teen.call('GET', '/api/items')).body[0].name, 'Family card');
    } finally { a.stop(); }
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('upgrade: an under-13 member is removed completely; the shop stays with the parent', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cardshop-u13-'));
  try {
    makeLegacy(dir, ['parent@example.com']);
    migrateLegacy(dir, ['little@example.com']);
    const a = await legacyApp(dir);
    try {
      const kid = client(a.b);
      await kid.call('POST', '/api/auth/dev', { email: 'little@example.com' });
      assert.equal((await kid.call('POST', '/api/account/profile', { name: 'L', birth_ym: ym(9), country: 'US' })).body.under13, true);
      const g = new Database(path.join(dir, 'global.db'));
      assert.equal(g.prepare("SELECT COUNT(*) AS n FROM users WHERE email = 'little@example.com'").get().n, 0);
      const owner = g.prepare("SELECT u.email FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.role = 'owner'").get();
      g.close();
      assert.equal(owner.email, 'parent@example.com');
    } finally { a.stop(); }
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('upgrade resumes safely after a crash half-way', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cardshop-crash-'));
  try {
    makeLegacy(dir, []);
    fs.mkdirSync(path.join(dir, 'photos'));
    // Simulate: accounts db written under its temp name, files not moved yet.
    const done = migrateLegacy(dir, ['mom@example.com']);
    fs.renameSync(path.join(dir, 'global.db'), path.join(dir, 'global.db.migrating'));
    fs.renameSync(path.join(dir, 'shops', String(done.shopId), 'shop.db'), path.join(dir, 'cards.db'));
    fs.renameSync(path.join(dir, 'shops', String(done.shopId), 'photos'), path.join(dir, 'photos'));
    const again = migrateLegacy(dir, ['mom@example.com']);
    assert.equal(again.resumed, true);
    assert.ok(fs.existsSync(path.join(dir, 'global.db')) && !fs.existsSync(path.join(dir, 'global.db.migrating')));
    assert.ok(!fs.existsSync(path.join(dir, 'cards.db')));
    const shop = new Database(path.join(dir, 'shops', String(again.shopId), 'shop.db'));
    assert.equal(shop.prepare('SELECT name FROM items').get().name, 'Family card');
    shop.close();
    assert.equal(migrateLegacy(dir, ['mom@example.com']), null, 'and only once');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('round 3: exact email scrub, interrupted deletions cleaned at start, orphan shop of an under-13 removed', async () => {
  const g = env.app.locals.g;
  g.prepare("INSERT INTO audit_log (action, detail) VALUES ('invite_created', 'aa@b.com as viewer')").run();
  const short = await signUp(base, 'a@b.com', { shop: null });
  await short.call('DELETE', '/api/account', { confirm: 'DELETE' });
  assert.equal(g.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE detail = 'aa@b.com as viewer'").get().n, 1, 'other emails untouched');

  const shops = path.join(env.dir, 'shops');
  fs.mkdirSync(path.join(shops, '.deleted-99-1'), { recursive: true });
  const { ShopRegistry } = await import('../platform.js');
  new ShopRegistry({ dir: env.dir, build: () => null }); // eslint-disable-line no-new
  assert.ok(!fs.existsSync(path.join(shops, '.deleted-99-1')));

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cardshop-orphan-'));
  try {
    makeLegacy(dir, []);
    const m = migrateLegacy(dir, ['only-kid@example.com']);
    const a = await legacyApp(dir);
    try {
      const kid = client(a.b);
      await kid.call('POST', '/api/auth/dev', { email: 'only-kid@example.com' });
      assert.equal((await kid.call('POST', '/api/account/profile', { name: 'K', birth_ym: ym(9), country: 'US' })).body.under13, true);
    } finally { a.stop(); }
    const gg = new Database(path.join(dir, 'global.db'));
    assert.equal(gg.prepare('SELECT COUNT(*) AS n FROM shops').get().n, 0);
    gg.close();
    assert.ok(!fs.existsSync(path.join(dir, 'shops', String(m.shopId))));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
