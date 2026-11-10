import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { listingInfo, snippetPriceCents } from '../deals.js';
import { startApp, signUp } from './helpers.js';

// TCGdex fake (card details for catalog_id searches)
const CARD = { id: 'sv03-125', localId: '125', name: 'Charizard ex', set: { id: 'sv03', name: 'Obsidian Flames', cardCount: { official: 197 } },
  pricing: { tcgplayer: { unit: 'USD', holofoil: { marketPrice: 5.63 } } } };
const fetchImpl = async (url) => {
  const u = new URL(url);
  const ok = (b, s = 200) => ({ ok: s < 400, status: s, json: async () => b });
  return u.pathname.endsWith('/cards/sv03-125') ? ok(CARD) : ok({}, 404);
};

// Firecrawl fake
const fc = { calls: [], mode: 'ok', web: [], json: null };
const firecrawlFetch = async (url, init) => {
  const body = JSON.parse(init.body);
  fc.calls.push({ url, body, auth: init.headers.authorization });
  const ok = (b, s = 200) => ({ ok: s < 400, status: s, json: async () => b });
  if (fc.mode === 'down') throw new Error('network');
  if (fc.mode === '402') return ok({ success: false, error: 'Insufficient credits' }, 402);
  if (fc.mode === '500') return ok({ success: false, error: 'boom' }, 500);
  if (url.endsWith('/search')) return ok({ success: true, data: { web: fc.web }, creditsUsed: 2 });
  return ok({ success: true, data: { json: fc.json, metadata: { creditsUsed: 5 } } });
};

let env; let c;
const status = async () => (await c.call('GET', '/api/deals/status')).body;

before(async () => {
  env = await startApp({ fetchImpl, firecrawlFetch, firecrawlKey: 'fc-test', billing: { welcomeCredits: 20 }, dealsRateMax: 1000 });
  c = await signUp(env.base, 'dealer@example.com', { shop: 'Deals' });
});
after(() => env.stop());

test('listing links and snippet prices are read carefully', () => {
  assert.deepEqual(listingInfo('https://www.ebay.com/itm/880063427424?_trkparms=x&hash=1'), { source: 'eBay', url: 'https://www.ebay.com/itm/880063427424' });
  assert.equal(listingInfo('https://www.whatnot.com/listing/TGlzdGluZ05vZGU6MTY4ODg0MTY0Ng==?srsltid=abc').source, 'Whatnot');
  assert.equal(listingInfo('https://www.ebay.com/b/Charizard/2536/bn_1'), null, 'category pages are not listings');
  assert.equal(listingInfo('http://www.ebay.com/itm/1'), null, 'https only');
  assert.equal(listingInfo('https://evil.com/itm/1?x=ebay.com'), null);
  assert.equal(listingInfo('https://ebay.com.evil.io/itm/1'), null);
  assert.equal(listingInfo('javascript:alert(1)'), null);
  assert.equal(snippetPriceCents('1 Available • Near Mint. $8.00 + shipping'), 800);
  assert.equal(snippetPriceCents('Buy · /ea$1,247.99 each ; $45.59'), 124799);
  assert.equal(snippetPriceCents('$6 + shipping'), 600);
  assert.equal(snippetPriceCents('no price here, 125/197'), null);
  assert.equal(snippetPriceCents('$0.00'), null);
});

test('search: costs 2 credits, keeps only real listings, refunds when nothing is found', async () => {
  assert.equal((await status()).enabled, true);
  assert.equal((await status()).balance, 20);
  fc.web = [
    { url: 'https://www.whatnot.com/listing/AAA111==?srsltid=1', title: 'Charizard ex 125/197', description: '1 Available • Near Mint. $8.00 + shipping' },
    { url: 'https://www.whatnot.com/listing/AAA111==?srsltid=2', title: 'dup', description: '' },
    { url: 'https://www.ebay.com/itm/123456', title: 'Charizard ex 125/197 NM', description: 'Near Mint, raw' },
    { url: 'https://www.ebay.com/b/Charizard/2536', title: 'category', description: '$1.00' },
    { url: 'https://www.tcgplayer.com/product/509879/x', title: 'Charizard ex - 125/197', description: 'Card text' },
  ];
  let r = await c.call('POST', '/api/deals/search', { catalog_id: 'sv03-125' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.listings.length, 3);
  assert.deepEqual(r.body.listings.map((l) => l.source), ['Whatnot', 'eBay', 'TCGplayer']);
  assert.equal(r.body.listings[0].url, 'https://www.whatnot.com/listing/AAA111==');
  assert.equal(r.body.listings[0].snippetCents, 800);
  assert.equal(r.body.listings[1].snippetCents, null);
  assert.equal(r.body.marketCents, 563);
  assert.equal(r.body.credits, 2);
  assert.equal(r.body.balance, 18);
  const sent = fc.calls.at(-1);
  assert.match(sent.body.query, /Charizard ex 125\/197 Obsidian Flames/);
  assert.deepEqual(sent.body.includeDomains, ['ebay.com', 'whatnot.com', 'tcgplayer.com', 'mercari.com']);
  assert.equal(sent.auth, 'Bearer fc-test');

  fc.web = [{ url: 'https://example.com/blog', title: 'x' }];
  r = await c.call('POST', '/api/deals/search', { query: 'pikachu' });
  assert.equal(r.status, 200);
  assert.equal(r.body.listings.length, 0);
  assert.equal(r.body.credits, 0);
  assert.equal(r.body.balance, 18, 'nothing found → free');

  assert.equal((await c.call('POST', '/api/deals/search', { query: 'x' })).status, 400);
  assert.equal((await c.call('POST', '/api/deals/search', {})).status, 400);
  assert.equal((await c.call('POST', '/api/deals/search', { catalog_id: 'nope-1' })).status, 404);
  assert.equal((await status()).balance, 18, 'bad requests cost nothing');
});

test('price check: 3 credits, cached repeat is free, no price is free, failures refunded', async () => {
  fc.json = { price_usd: 8.09, shipping_usd: 1.5, is_available: true, is_graded: false, grade: '', is_single_card: true, condition: 'Near Mint' };
  let r = await c.call('POST', '/api/deals/price', { url: 'https://www.ebay.com/itm/880063427424?_trk=1' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.priceCents, 809);
  assert.equal(r.body.shippingCents, 150);
  assert.equal(r.body.credits, 3);
  assert.equal(r.body.balance, 15);
  // same listing again (any shop) within an hour → free, no new Firecrawl call
  const n = fc.calls.length;
  r = await c.call('POST', '/api/deals/price', { url: 'https://www.ebay.com/itm/880063427424' });
  assert.equal(r.body.priceCents, 809);
  assert.equal(r.body.credits, 0);
  assert.equal(fc.calls.length, n);
  // the page had no price → free
  fc.json = { price_usd: null, is_available: false, is_graded: false, is_single_card: true };
  r = await c.call('POST', '/api/deals/price', { url: 'https://www.ebay.com/itm/1111' });
  assert.equal(r.body.priceCents, null);
  assert.equal(r.body.available, false);
  assert.equal(r.body.credits, 0);
  // Firecrawl down / out of credits / error → friendly error, refunded
  for (const [mode, code] of [['down', 502], ['402', 503], ['500', 502]]) {
    fc.mode = mode;
    r = await c.call('POST', '/api/deals/price', { url: `https://www.ebay.com/itm/22${code}` });
    assert.equal(r.status, code, mode);
    assert.ok(!/firecrawl/i.test(r.body.error), 'no vendor jargon');
  }
  fc.mode = 'ok';
  assert.equal((await status()).balance, 15);
  // only listing links from known marketplaces
  for (const url of ['https://evil.com/itm/1', 'file:///etc/passwd', 'https://www.ebay.com/', 'http://169.254.169.254/latest']) {
    assert.equal((await c.call('POST', '/api/deals/price', { url })).status, 400, url);
  }
  // the admin's cost view gets what Firecrawl charged us
  const g = env.app.locals.g;
  assert.equal(g.prepare("SELECT cost_micro FROM credit_ledger WHERE feature = 'dealPrice' AND kind = 'use' ORDER BY id LIMIT 1").get().cost_micro, 5 * 5300);
});

test('out of credits, viewers, and deal finder switched off', async () => {
  // 15 credits left: 5 price checks... spend down with searches of 2 → 1 left
  fc.web = [{ url: 'https://www.ebay.com/itm/9', title: 't', description: '' }];
  let r;
  for (let i = 0; i < 7; i++) r = await c.call('POST', '/api/deals/search', { query: `card ${i}` });
  assert.equal((await status()).balance, 1);
  r = await c.call('POST', '/api/deals/search', { query: 'card again' });
  assert.equal(r.status, 402);
  assert.match(r.body.error, /Out of AI credits \(this needs 2\)/);

  const inv = (await c.call('POST', '/api/team/invites', { email: 'look@example.com', role: 'viewer' })).body;
  const v = await signUp(env.base, 'look@example.com', { shop: null });
  await v.call('POST', `/api/invites/${inv.token}/accept`);
  assert.equal((await v.call('POST', '/api/deals/search', { query: 'pikachu' })).status, 403);

  const off = await startApp({ fetchImpl, firecrawlFetch, firecrawlKey: '' });
  try {
    const o = await signUp(off.base, 'off@example.com', { shop: 'Off' });
    assert.equal((await o.call('GET', '/api/deals/status')).body.enabled, false);
    const x = await o.call('POST', '/api/deals/search', { query: 'pikachu' });
    assert.equal(x.status, 503);
    assert.equal((await o.call('GET', '/api/ai/status')).body.balance, 100, 'nothing charged');
  } finally { off.stop(); }
});

test('review fix: "nothing found" is free only 10 times a day per shop; empty pages are remembered', async () => {
  const d = await signUp(env.base, 'misses@example.com', { shop: 'Misses' }); // 20 credits
  const bal = async () => (await d.call('GET', '/api/deals/status')).body.balance;
  fc.json = null; // pages without anything readable
  const before = fc.calls.length;
  for (let i = 0; i < 10; i++) {
    const r = await d.call('POST', '/api/deals/price', { url: `https://www.ebay.com/itm/5550${i}` });
    assert.equal(r.body.credits, 0, `miss ${i} free`);
  }
  assert.equal(await bal(), 20);
  let r = await d.call('POST', '/api/deals/price', { url: 'https://www.ebay.com/itm/555099' });
  assert.equal(r.body.credits, 3, 'the 11th miss today is charged');
  assert.equal(await bal(), 17);
  // asking again about a page we already read (even an empty one): free, and no new outside request
  const n = fc.calls.length;
  r = await d.call('POST', '/api/deals/price', { url: 'https://www.ebay.com/itm/55500' });
  assert.equal(r.body.credits, 0);
  assert.equal(fc.calls.length, n);
  assert.equal(fc.calls.length - before, 11);
  // empty searches count toward the same daily allowance
  fc.web = [];
  r = await d.call('POST', '/api/deals/search', { query: 'nothing at all' });
  assert.equal(r.body.credits, 2);
});

test('the deal finder is rate limited per person (protects everyone\'s credits)', async () => {
  const e = await startApp({ fetchImpl, firecrawlFetch, firecrawlKey: 'fc-test', dealsRateMax: 3 });
  try {
    const o = await signUp(e.base, 'fast@example.com', { shop: 'Fast' });
    fc.web = [];
    const codes = [];
    for (let i = 0; i < 4; i++) codes.push((await o.call('POST', '/api/deals/search', { query: `fast ${i}` })).status);
    assert.deepEqual(codes, [200, 200, 200, 429]);
  } finally { e.stop(); }
});
