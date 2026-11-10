import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { normalizeLink, slugError, slugify } from '../storefront.js';
import { startApp, signUp, client } from './helpers.js';

const JPEG = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=';
const day = (n) => { const d = new Date(Date.now() + n * 864e5); return d.toISOString().slice(0, 10); };
let env; let owner; let anon;
const base = { published: false, listed: true, tagline: '', bio: '', avatar: '', links: {}, featured: [], showPrices: true, tz: 'UTC' };

before(async () => {
  env = await startApp({ billing: { welcomeCredits: 10, referralCredits: 50, referralMonthlyCap: 2 } });
  owner = await signUp(env.base, 'seller@example.com', { shop: "Alex's Card Vault" });
  anon = client(env.base);
});
after(() => env.stop());

test('links: handles become links, pasted links must be on the right site, nothing unsafe', () => {
  assert.equal(normalizeLink('whatnot', '@alexcards'), 'https://www.whatnot.com/user/alexcards');
  assert.equal(normalizeLink('tiktok', 'alex.cards'), 'https://www.tiktok.com/@alex.cards');
  assert.equal(normalizeLink('instagram', 'http://instagram.com/alex'), 'https://instagram.com/alex');
  assert.equal(normalizeLink('youtube', 'youtube.com/@alex'), 'https://youtube.com/@alex');
  assert.equal(normalizeLink('website', 'alexcards.com'), 'https://alexcards.com/');
  assert.equal(normalizeLink('tiktok', '  '), '');
  for (const [k, v] of [['tiktok', 'https://evil.com/@x'], ['whatnot', 'https://whatnot.com.evil.io/user/x'], ['website', 'javascript:alert(1)'],
    ['instagram', 'a b'], ['discord', 'myserver'], ['website', 'https://user:pw@site.com'], ['website', 'https://127.0.0.1/'], ['website', 'https://localhost/x'],
    ['x', 'https://x.com:8443/a']]) {
    assert.throws(() => normalizeLink(k, v), undefined, `${k} ${v}`);
  }
  assert.equal(slugify("Alex's Card Vault!"), 'alexs-card-vault');
  assert.equal(slugError('ab'), slugError('ab') && slugError('ab'));
  assert.ok(slugError('admin')); assert.ok(slugError('-abc')); assert.ok(slugError('a--b')); assert.ok(slugError('ABC'));
  assert.equal(slugError('alexs-card-vault'), '');
});

test('editor: suggested link, publishing rules, link checks, slug taken', async () => {
  let r = await owner.call('GET', '/api/storefront');
  assert.equal(r.status, 200);
  assert.equal(r.body.slug, 'alexs-card-vault');
  assert.equal(r.body.published, false);
  assert.equal((await anon.call('GET', '/api/public/s/alexs-card-vault')).status, 404, 'not public until published');

  r = await owner.call('PUT', '/api/storefront', { ...base, slug: 'alexs-card-vault', published: true });
  assert.equal(r.status, 200);
  assert.equal(r.body.published, false);
  assert.match(r.body.problems.links, /at least one place/);
  // the only link typed is bad → not live, and the real reason is shown
  r = await owner.call('PUT', '/api/storefront', { ...base, slug: 'alexs-card-vault', published: true, links: { tiktok: '@my name' } });
  assert.equal(r.body.published, false);
  assert.match(r.body.problems.links, /TikTok name has characters/);
  assert.match(r.body.problems['links.tiktok'], /TikTok name/);
  // a bad link doesn't block the rest: everything else saves and the problem is reported
  r = await owner.call('PUT', '/api/storefront', { ...base, slug: 'alexs-card-vault', bio: 'Saved anyway', links: { tiktok: 'https://evil.com/x', constructor: 'https://evil.com' } });
  assert.equal(r.status, 200);
  assert.match(r.body.problems['links.tiktok'], /isn't a TikTok link/);
  assert.equal(r.body.bio, 'Saved anyway');
  assert.deepEqual(r.body.links, {}, 'bad and unknown links not stored');
  r = await owner.call('PUT', '/api/storefront', { ...base, slug: 'Admin', links: { tiktok: '@a' } });
  assert.equal(r.status, 200);
  assert.ok(r.body.problems.slug);
  assert.equal(r.body.slug, 'alexs-card-vault', 'kept the last good link');
  assert.equal(r.body.links.tiktok, 'https://www.tiktok.com/@a');

  const other = await signUp(env.base, 'other@example.com', { shop: 'Other Shop' });
  assert.equal((await other.call('PUT', '/api/storefront', { ...base, slug: 'other-shop', published: true, links: { whatnot: '@other' } })).status, 200);
  r = await owner.call('PUT', '/api/storefront', { ...base, slug: 'other-shop', links: { tiktok: '@a' } });
  assert.equal(r.body.problems.slug, 'That link is taken. Try another.');
  assert.equal(r.body.slug, 'alexs-card-vault');
  // the other shop's suggestion skips taken links
  const third = await signUp(env.base, 'third@example.com', { shop: 'Other Shop' });
  assert.equal((await third.call('GET', '/api/storefront')).body.slug, 'other-shop-2');
});

test('public page: only published info, upcoming shows, in-stock featured cards, no costs or notes', async () => {
  const add = async (b) => (await owner.call('POST', '/api/items', b)).body;
  const photo = (await owner.call('POST', '/api/photos', { data: JPEG })).body.url;
  const secretPhoto = (await owner.call('POST', '/api/photos', { data: JPEG })).body.url;
  const backPhoto = (await owner.call('POST', '/api/photos', { data: JPEG })).body.url;
  const a = await add({ name: 'Charizard ex', set_name: 'Obsidian Flames', card_number: '125', qty: 1, cost_cents: 300, price_cents: 899, notes: 'SECRET NOTE', photos: [photo, backPhoto] });
  const sold = await add({ name: 'Gone Card', qty: 0, cost_cents: 1, price_cents: 100 });
  const b = await add({ name: 'Pikachu', qty: 2, cost_cents: 50, price_cents: 0, image_url: 'https://assets.tcgdex.net/en/base/base1/58/high.webp', photos: [secretPhoto] });
  await owner.call('POST', '/api/shows', { title: 'Old show', date: day(-3), time: '19:00', platform: 'whatnot' });
  await owner.call('POST', '/api/shows', { title: 'Friday Night Rips', date: day(2), time: '19:00', platform: 'whatnot' });
  await owner.call('POST', '/api/shows', { title: 'Later show', date: day(9), time: '18:00', platform: 'tiktok' });
  const avatar = (await owner.call('POST', '/api/photos', { data: JPEG })).body.url;

  let r = await owner.call('PUT', '/api/storefront', {
    ...base, slug: 'alexs-card-vault', published: true, tagline: 'Fresh pulls every Friday', bio: 'Hi!', avatar,
    links: { whatnot: '@alexcards', tiktok: '@alex.cards', bogus: 'x' }, featured: [b.id, a.id, sold.id, 999999],
  });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  r = await anon.call('GET', '/api/public/s/alexs-card-vault');
  assert.equal(r.status, 200);
  const p = r.body;
  const text = JSON.stringify(p);
  for (const leak of ['SECRET NOTE', 'cost', 'seller@example.com', 'alexcards"']) assert.ok(!text.includes(leak), `leaked ${leak}`);
  assert.equal(p.name, "Alex's Card Vault");
  assert.deepEqual(p.links.map((l) => l.key), ['whatnot', 'tiktok']);
  assert.equal(p.links[0].url, '/api/public/s/alexs-card-vault/go/whatnot');
  assert.deepEqual(p.shows.map((s) => s.title), ['Friday Night Rips', 'Later show']);
  assert.equal(p.shows[1].where, 'TikTok');
  assert.deepEqual(p.featured.map((f) => f.name), ['Pikachu', 'Charizard ex'], 'in your order, sold-out hidden');
  assert.equal(p.featured[0].price, null, 'no price set → none shown');
  assert.equal(p.featured[1].price, 899);
  assert.match(p.featured[1].image, /^\/api\/public\/s\/alexs-card-vault\/img\/[a-f0-9]{32}\.jpg$/);
  assert.equal(p.live.label, 'Whatnot');

  // photos: avatar + featured first photos only
  assert.equal((await anon.call('GET', p.avatar, null, { raw: true })).status, 200);
  assert.equal((await anon.call('GET', p.featured[1].image, null, { raw: true })).status, 200);
  assert.equal((await anon.call('GET', `/api/public/s/alexs-card-vault/img/${secretPhoto.split('/').pop()}`, null, { raw: true })).status, 200, 'first photo of a featured card is public');
  assert.equal((await anon.call('GET', `/api/public/s/alexs-card-vault/img/${backPhoto.split('/').pop()}`, null, { raw: true })).status, 404, 'other photos stay private');
  assert.equal((await anon.call('GET', '/api/public/s/alexs-card-vault/img/..%2F..%2Fshop.db', null, { raw: true })).status, 404);
  assert.equal((await anon.call('GET', `/api/photos/${avatar.split('/').pop()}`, null, { raw: true })).status, 401, 'private photo route still needs sign-in');

  // hide prices
  await owner.call('PUT', '/api/storefront', { ...base, slug: 'alexs-card-vault', published: true, links: { whatnot: '@alexcards' }, featured: [a.id], showPrices: false });
  assert.equal((await anon.call('GET', '/api/public/s/alexs-card-vault')).body.featured[0].price, null);
});

test('clicks and visits are counted; redirects only go to the shop\'s own links', async () => {
  await fetch(`${env.base}/api/public/s/alexs-card-vault/go/whatnot`, { redirect: 'manual' });
  const manual = await fetch(`${env.base}/api/public/s/alexs-card-vault/go/whatnot`, { redirect: 'manual' });
  assert.equal(manual.status, 302);
  assert.equal(manual.headers.get('location'), 'https://www.whatnot.com/user/alexcards');
  const nope = await fetch(`${env.base}/api/public/s/alexs-card-vault/go/tiktok`, { redirect: 'manual' });
  assert.equal(nope.headers.get('location'), '/s/alexs-card-vault', 'removed link → back to the page');
  const bad = await fetch(`${env.base}/api/public/s/alexs-card-vault/go/evil`, { redirect: 'manual' });
  assert.equal(bad.headers.get('location'), '/discover');
  const st = (await owner.call('GET', '/api/storefront')).body.stats;
  assert.ok(st.views30 >= 2);
  assert.equal(st.clicks30.find((c) => c.key === 'whatnot').n, 2);
});

test('discover lists published, listed shops; unlisting and unpublishing hide them', async () => {
  let list = (await anon.call('GET', '/api/public/discover')).body;
  assert.deepEqual(list.map((s) => s.slug).sort(), ['alexs-card-vault', 'other-shop']);
  assert.equal(list[0].slug, 'alexs-card-vault', 'shops with a show coming up first');
  await owner.call('PUT', '/api/storefront', { ...base, slug: 'alexs-card-vault', published: true, listed: false, links: { whatnot: '@alexcards' } });
  list = (await anon.call('GET', '/api/public/discover')).body;
  assert.deepEqual(list.map((s) => s.slug), ['other-shop']);
  assert.equal((await anon.call('GET', '/api/public/s/alexs-card-vault')).status, 200, 'unlisted is still reachable by link');
  await owner.call('PUT', '/api/storefront', { ...base, slug: 'alexs-card-vault', published: false, links: { whatnot: '@alexcards' } });
  assert.equal((await anon.call('GET', '/api/public/s/alexs-card-vault')).status, 404);
  await owner.call('PUT', '/api/storefront', { ...base, slug: 'alexs-card-vault', published: true, links: { whatnot: '@alexcards' } });
});

test('roles: helpers and viewers can see but not change the storefront', async () => {
  for (const role of ['helper', 'viewer']) {
    const inv = (await owner.call('POST', '/api/team/invites', { email: `sf-${role}@example.com`, role })).body;
    const m = await signUp(env.base, `sf-${role}@example.com`, { shop: null });
    await m.call('POST', `/api/invites/${inv.token}/accept`);
    assert.equal((await m.call('GET', '/api/storefront')).status, 200);
    assert.equal((await m.call('PUT', '/api/storefront', { ...base, slug: 'hijack', links: { tiktok: '@x' } })).status, 403, role);
  }
});

test('referrals: a new owner from a storefront earns that shop 50 credits, once per person, capped', async () => {
  const bal = async () => (await owner.call('GET', '/api/ai/status')).body.balance;
  const start = await bal();
  const ledgerKinds = async () => (await owner.call('GET', '/api/ai/status')).body.ledger.map((l) => l.kind);
  const newOwner = await signUp(env.base, 'friend1@example.com', { shop: null });
  assert.equal((await newOwner.call('POST', '/api/shops', { name: 'Friend Shop', ref: 'alexs-card-vault' })).status, 201);
  assert.equal(await bal(), start + 50);
  assert.equal((await ledgerKinds())[0], 'referral');
  // same person again (second shop, or after deleting their account) → nothing
  await newOwner.call('POST', '/api/shops', { name: 'Friend Shop 2', ref: 'alexs-card-vault' });
  assert.equal(await bal(), start + 50);
  await newOwner.call('DELETE', '/api/account', { confirm: 'DELETE' });
  const again = await signUp(env.base, 'friend1@example.com', { shop: null });
  await again.call('POST', '/api/shops', { name: 'Friend Shop 3', ref: 'alexs-card-vault' });
  assert.equal(await bal(), start + 50);
  // referring yourself: no
  await owner.call('POST', '/api/shops', { name: 'My Second', ref: 'alexs-card-vault' });
  await owner.call('POST', `/api/shops/${owner.shopId}/select`);
  assert.equal(await bal(), start + 50);
  // unknown/unpublished link: shop is still created, no bonus
  const f2 = await signUp(env.base, 'friend2@example.com', { shop: null });
  assert.equal((await f2.call('POST', '/api/shops', { name: 'F2', ref: 'no-such-shop' })).status, 201);
  // cap: 2 per 30 days
  const f3 = await signUp(env.base, 'friend3@example.com', { shop: null });
  await f3.call('POST', '/api/shops', { name: 'F3', ref: 'alexs-card-vault' });
  const f4 = await signUp(env.base, 'friend4@example.com', { shop: null });
  await f4.call('POST', '/api/shops', { name: 'F4', ref: 'alexs-card-vault' });
  assert.equal(await bal(), start + 100);
  assert.equal((await owner.call('GET', '/api/storefront')).body.stats.referrals, 3);
});

test('link previews and deleted shops', async () => {
  const dist = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'dist', 'index.html');
  if (fs.existsSync(dist)) {
    await owner.call('PUT', '/api/storefront', { ...base, slug: 'alexs-card-vault', published: true, tagline: 'Rips & <b>deals</b> "live"', links: { whatnot: '@alexcards' } });
    const html = await (await fetch(`${env.base}/s/alexs-card-vault`)).text();
    assert.match(html, /<title>Alex&#39;s Card Vault · Card Shop HQ<\/title>/);
    assert.match(html, /og:description" content="Rips &amp; &lt;b&gt;deals&lt;\/b&gt; &quot;live&quot;"/);
    const plain = await (await fetch(`${env.base}/s/nobody-here`)).text();
    assert.ok(!plain.includes('og:title'));
  }
  const other = await signUp(env.base, 'gone@example.com', { shop: 'Gone Shop' });
  await other.call('PUT', '/api/storefront', { ...base, slug: 'gone-shop', published: true, links: { whatnot: '@gone' } });
  assert.equal((await anon.call('GET', '/api/public/s/gone-shop')).status, 200);
  await other.call('DELETE', '/api/shops/current', { confirm: 'Gone Shop' });
  assert.equal((await anon.call('GET', '/api/public/s/gone-shop')).status, 404);
  assert.ok(!(await anon.call('GET', '/api/public/discover')).body.some((s) => s.slug === 'gone-shop'));
});

test('review fixes: hide always works, good link kept, show changes update Discover, no prototype keys, images have their own limit', async () => {
  const live = { ...base, slug: 'alexs-card-vault', published: true, links: { whatnot: '@alexcards' } };
  assert.equal((await owner.call('PUT', '/api/storefront', live)).status, 200);
  // half-typed bad link while live: the good one is kept and the page stays up
  let r = await owner.call('PUT', '/api/storefront', { ...live, links: { whatnot: 'https://evil.com/x' } });
  assert.equal(r.body.links.whatnot, 'https://www.whatnot.com/user/alexcards');
  assert.equal(r.body.published, true);
  // clearing every link while live: stays live with the old links, and says why
  r = await owner.call('PUT', '/api/storefront', { ...live, links: {} });
  assert.equal(r.body.published, true);
  assert.ok(r.body.problems.links);
  assert.equal(r.body.links.whatnot, 'https://www.whatnot.com/user/alexcards', 'live page keeps its links');
  assert.equal((await anon.call('GET', '/api/public/s/alexs-card-vault')).body.links.length, 1);
  // hide works no matter what
  r = await owner.call('POST', '/api/storefront/hide');
  assert.equal(r.status, 200);
  assert.equal(r.body.published, false);
  assert.equal((await anon.call('GET', '/api/public/s/alexs-card-vault')).status, 404);
  const inv = (await owner.call('POST', '/api/team/invites', { email: 'sf-h2@example.com', role: 'helper' })).body;
  const helper = await signUp(env.base, 'sf-h2@example.com', { shop: null });
  await helper.call('POST', `/api/invites/${inv.token}/accept`);
  assert.equal((await helper.call('POST', '/api/storefront/hide')).status, 403);
  await owner.call('PUT', '/api/storefront', live);

  // Discover's "next show" follows show changes made on the Grow page
  const g = env.app.locals.g;
  const next = () => g.prepare('SELECT next_show FROM storefronts WHERE slug = ?').get('alexs-card-vault').next_show;
  const shows = (await owner.call('GET', '/api/shows')).body.filter((x) => x.status === 'planned');
  for (const sh of shows) await owner.call('DELETE', `/api/shows/${sh.id}`);
  assert.equal(next(), null);
  const made = (await owner.call('POST', '/api/shows', { title: 'Tomorrow', date: day(1), time: '18:00', platform: 'whatnot' })).body;
  assert.equal(next(), `${day(1)} 18:00`);
  await owner.call('PUT', `/api/shows/${made.id}`, { ...made, status: 'done' });
  assert.equal(next(), null);

  // inherited object names are not channels
  for (const key of ['toString', 'constructor', '__proto__', 'hasOwnProperty']) {
    const res = await fetch(`${env.base}/api/public/s/alexs-card-vault/go/${key}`, { redirect: 'manual' });
    assert.equal(res.headers.get('location'), '/discover', key);
  }
  assert.ok(!(await owner.call('GET', '/api/storefront')).body.stats.clicks30.some((c) => c.key === 'toString'));

  // lots of pictures don't use up the page allowance
  const avatar = (await owner.call('POST', '/api/photos', { data: JPEG })).body.url;
  await owner.call('PUT', '/api/storefront', { ...live, avatar });
  const img = `/api/public/s/alexs-card-vault/img/${avatar.split('/').pop()}`;
  const viewer = client(env.base);
  let lastImg = 0;
  for (let i = 0; i < 130; i++) lastImg = (await viewer.call('GET', img, null, { raw: true })).status;
  assert.equal(lastImg, 200);
  assert.equal((await viewer.call('GET', '/api/public/s/alexs-card-vault')).status, 200);
});
