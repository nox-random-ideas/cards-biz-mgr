#!/usr/bin/env node
// Card Shop HQ demo: starts the app locally with a ready-made demo shop to explore.
//
//   npm run build && npm run demo            # then open http://localhost:3000 → "Dev sign in"
//   npm run demo -- --fresh                  # throw away the demo data and seed it again
//
// Sign in with:  demo@cardshop.example  (the demo owner, also the Card Shop HQ admin)
//
// Everything lives in ./demo-data (git-ignored) and never touches real data.
// AI card reading uses a SIMULATED reader (no API key needed): it returns ready-made
// readings instead of looking at the photo. Set ANTHROPIC_API_KEY to use real Claude.
// The deal finder only works if FIRECRAWL_API_KEY is set.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from '../server/index.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIR = path.resolve(path.join(root, 'demo-data')); // always its own folder, never real data
const PORT = Number(process.env.PORT || 3000);
const BASE = `http://127.0.0.1:${PORT}`;
const OWNER = 'demo@cardshop.example';

if (process.env.WEBSITE_SITE_NAME || process.env.NODE_ENV === 'production') {
  console.error('The demo is for your own computer only (it turns on dev sign-in). Not starting.');
  process.exit(1);
}
if (!fs.existsSync(path.join(root, 'dist', 'index.html'))) {
  console.error('Build the app first:  npm run build');
  process.exit(1);
}
if (process.argv.includes('--fresh')) fs.rmSync(DIR, { recursive: true, force: true });
// Seeding writes a marker when it finishes; a half-seeded folder is started over.
const SEEDED = path.join(DIR, '.demo-seeded');
const needsSeed = !fs.existsSync(SEEDED);
if (needsSeed) fs.rmSync(DIR, { recursive: true, force: true });

// ---------------------------------------------------------------------------
// Simulated AI reader: each photo "finds" the next page of cards from this list.
// ---------------------------------------------------------------------------
const card = (name, set_name, card_number, extra = {}) => ({
  name, set_name, card_number, category: 'card', variant: 'holo', is_graded: false, grading_company: '', grade: '',
  condition_guess: 'NM', language: 'English', confidence: 'high', notes: '', ...extra,
});
const READINGS = [
  [card('Charmander', '151', '168/165', { variant: 'special_illustration' }), card('Squirtle', '151', '170/165', { variant: 'special_illustration' }),
    card('Bulbasaur', '151', '166/165', { variant: 'special_illustration' }), card('Iono', 'Paldea Evolved', '254/193', { variant: 'full_art', confidence: 'medium', notes: 'Light whitening on the back edge' })],
  [card('Pikachu ex', 'Surging Sparks', '238/191', { variant: 'special_illustration' }), card('Eevee', '151', '133/165', { variant: 'normal' })],
];
let reading = 0;
const simulatedClaude = () => ({
  beta: { messages: { create: async () => {
    await new Promise((r) => setTimeout(r, 1400)); // feels like a real read
    const cards = READINGS[reading++ % READINGS.length];
    return { model: 'claude-opus-5-5', stop_reason: 'end_turn', usage: { input_tokens: 1700, output_tokens: 450 }, content: [{ type: 'text', text: JSON.stringify({ cards }) }] };
  } } },
});

const realAi = Boolean(process.env.ANTHROPIC_API_KEY);
const app = createApp({
  dir: DIR,
  devLogin: true,
  secret: 'demo-only-not-secret',
  aiKey: process.env.ANTHROPIC_API_KEY || 'simulated',
  aiClientFactory: realAi ? undefined : simulatedClaude,
  firecrawlKey: process.env.FIRECRAWL_API_KEY || '',
  platformAdmins: [OWNER],
  authRateMax: 1000,
});

// Only this computer can reach the demo (it has password-less dev sign-in).
app.listen(PORT, '127.0.0.1', async () => {
  if (needsSeed) {
    console.log('Filling the demo shop (this takes a few seconds)…');
    try { await seed(); fs.writeFileSync(SEEDED, new Date().toISOString()); } catch (e) {
      console.error(`Seeding failed: ${e.message}\nCheck your internet connection (card data comes from api.tcgdex.net) and run  npm run demo  again.`);
      process.exit(1);
    }
  }
  console.log(`
  Card Shop HQ demo is running:  http://localhost:${PORT}
  Sign in: tap "Dev sign in" and use  ${OWNER}
  Public shop page:              http://localhost:${PORT}/s/lightning-card-co
  AI card reading:               ${realAi ? 'real Claude (ANTHROPIC_API_KEY)' : 'SIMULATED (set ANTHROPIC_API_KEY for real readings)'}
  Deal finder:                   ${process.env.FIRECRAWL_API_KEY ? 'on (FIRECRAWL_API_KEY)' : 'off (set FIRECRAWL_API_KEY to turn on)'}
  Data folder:                   ${DIR}  (npm run demo -- --fresh to start over)
`);
});

// ---------------------------------------------------------------------------
// Seeding goes through the app's own API, exactly like a person using it.
// ---------------------------------------------------------------------------
function client() {
  const jar = new Map();
  return async function call(method, url, body, tries = 3) {
    const res = await fetch(BASE + url, {
      method,
      headers: { 'content-type': 'application/json', 'x-requested-with': 'cardshop', cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; ') },
      body: body ? JSON.stringify(body) : undefined,
    });
    for (const c of res.headers.getSetCookie()) { const [pair] = c.split(';'); const i = pair.indexOf('='); jar.set(pair.slice(0, i), pair.slice(i + 1)); }
    const json = await res.json().catch(() => null);
    // The card database is on the internet: give it a couple more chances.
    if (res.status === 502 && tries > 1) { await new Promise((r) => setTimeout(r, 1500)); return call(method, url, body, tries - 1); }
    if (!res.ok) throw new Error(`${method} ${url} → ${res.status} ${json?.error || ''}`);
    return json;
  };
}

async function account(email, name, { birth = '1980-04', shop } = {}) {
  const call = client();
  await call('POST', '/api/auth/dev', { email, name });
  await call('POST', '/api/account/profile', { name, birth_ym: birth, country: 'US' });
  await call('POST', '/api/account/consent', { terms: true, privacy: true });
  if (shop) call.shopId = (await call('POST', '/api/shops', { name: shop })).id;
  return call;
}

const day = (offset) => { const d = new Date(); d.setDate(d.getDate() + offset); return d.toISOString().slice(0, 10); };
const whatnotFee = (p) => Math.round(p * 0.08 + p * 0.029) + 30;
const ebayFee = (p, ship) => Math.round((p + ship) * 0.1325) + 40;

async function seed() {
  const call = await account(OWNER, 'Alex', { shop: 'Lightning Card Co.' });
  await call('PUT', '/api/settings', {
    ownerName: 'Alex', monthlyProfitGoalCents: 40000, startingCashCents: 25000,
    listRounding: 'up99', defaultPlatform: 'whatnot', targetProfitPct: 30,
  });

  // Cards on the shelf, matched to the card database for stock images and live market prices.
  const shelf = {};
  async function addCard(key, q, { qty = 1, cost, condition = 'NM', kind = 'single', priceFactor = 1.1 } = {}) {
    const [c] = await call('GET', `/api/catalog/search?q=${encodeURIComponent(q)}&limit=1`);
    if (!c) throw new Error(`card not found: ${q}`);
    const market = c.marketCents ?? 500;
    const price = Math.max(99, Math.ceil((market * priceFactor + 1) / 100) * 100 - 1);
    const item = await call('POST', '/api/items', {
      name: c.name, set_name: c.setName, card_number: c.number, kind, condition, qty,
      cost_cents: cost ?? Math.round(market * 0.6), price_cents: price,
      image_url: c.image || '', catalog_id: c.id, rarity: c.rarity || '', market_cents: c.marketCents ?? null,
      location: kind === 'graded' ? 'Graded case' : 'Binder A',
    });
    shelf[key] = item;
    return item;
  }
  await addCard('zard151', 'Charizard ex 199', { cost: 21000 });
  await addCard('pikaex', 'Pikachu ex 238', { cost: 15500 });
  await addCard('lugia', 'Lugia V 186', { cost: 30000 });
  await addCard('gardevoir', 'Gardevoir ex 245', { qty: 3, cost: 3800 });
  await addCard('zardobf', 'Charizard ex 125', { qty: 6, cost: 250, priceFactor: 1.2 });
  await addCard('pikabase', 'Pikachu 58', { qty: 3, cost: 400, condition: 'LP' });
  await addCard('iono', 'Iono 254', { qty: 5, cost: 450 });
  await addCard('squirtle', 'Squirtle 170', { qty: 2, cost: 5200 });
  await addCard('bulbasaur', 'Bulbasaur 166', { qty: 2, cost: 3600 });
  await addCard('rayquaza', 'Rayquaza VMAX 218', { cost: 70000, kind: 'graded', condition: 'PSA 9', priceFactor: 1.25 });
  await call('POST', '/api/items', { name: 'Prismatic Evolutions Elite Trainer Box', kind: 'sealed', qty: 3, cost_cents: 5400, price_cents: 8999, location: 'Shelf 2' });
  await call('POST', '/api/items', { name: 'Surging Sparks Booster Bundle', kind: 'sealed', qty: 4, cost_cents: 2700, price_cents: 3999, location: 'Shelf 2' });

  // A binder bought at a card show for one price: the cost is split across its cards by value.
  const lot = await call('POST', '/api/lots', { name: 'Card show binder', date: day(-40), vendor: 'Spring card show', total_cost_cents: 12000, method: 'value' });
  const bulk = [];
  for (const q of ['Snorlax 143', 'Eevee 133', 'Charmander 168', 'Iono 254', 'Mewtwo ex 205']) {
    const [c] = await call('GET', `/api/catalog/search?q=${encodeURIComponent(q)}&limit=1`);
    if (c) bulk.push({ name: c.name, set_name: c.setName, card_number: c.number, qty: 1, image_url: c.image || '', catalog_id: c.id, market_cents: c.marketCents ?? null, price_cents: Math.max(99, Math.ceil(((c.marketCents ?? 100) * 1.1) / 100) * 100 - 1), location: 'Binder B' });
  }
  bulk.push({ name: 'Bulk commons', kind: 'lot', qty: 180, price_cents: 5, location: 'Bulk box' });
  await call('POST', '/api/items/bulk', { items: bulk, lot_id: lot.id });

  // Shows: four done (with sales), two coming up.
  const shows = [];
  for (const [i, s] of [[-49, 'Sunday Singles'], [-28, 'Live Rips Night'], [-14, 'Vintage Night'], [-2, 'Live Rips Night']].entries()) {
    shows.push(await call('POST', '/api/shows', { title: s[1], date: day(s[0]), time: '19:00', platform: 'whatnot', status: 'done', peak_viewers: 18 + i * 9, new_followers: 6 + i * 4, notes: 'Bundles sold out fast. Do more $5 starts.' }));
  }
  await call('POST', '/api/shows', { title: 'Live Rips Night', date: day(2), time: '19:00', platform: 'whatnot' });
  await call('POST', '/api/shows', { title: '151 Chase Night', date: day(9), time: '18:30', platform: 'whatnot' });

  // Sales over the last two months: mostly Whatnot shows, a few eBay.
  const sell = (dayOff, item, qty, price, { platform = 'whatnot', show, buyer = '' } = {}) => {
    const ship = platform === 'ebay' ? 499 : 0;
    return call('POST', '/api/sales', {
      date: day(dayOff), platform, show_id: show?.id ?? null, buyer, title: item.name,
      price_cents: price, shipping_charged_cents: ship, shipping_cost_cents: platform === 'ebay' ? 465 : 0,
      fees_cents: platform === 'ebay' ? ebayFee(price, ship) : whatnotFee(price),
      items: [{ item_id: item.id, qty }],
    });
  };
  await sell(-49, shelf.zardobf, 2, 1200, { show: shows[0], buyer: 'zardfan22' });
  await sell(-49, shelf.iono, 1, 1100, { show: shows[0], buyer: 'tcgmom' });
  await sell(-28, shelf.gardevoir, 1, 7400, { show: shows[1], buyer: 'psychicpower' });
  await sell(-28, shelf.pikabase, 1, 1300, { show: shows[1], buyer: 'vintagevibes' });
  await sell(-24, shelf.squirtle, 1, 9900, { platform: 'ebay', buyer: 'ebay-buyer-881' });
  await sell(-14, shelf.zardobf, 1, 900, { show: shows[2], buyer: 'pullrates' });
  await sell(-14, shelf.bulbasaur, 1, 7200, { show: shows[2], buyer: 'grasstype' });
  await sell(-9, shelf.iono, 1, 1200, { platform: 'ebay', buyer: 'ebay-buyer-102' });
  await sell(-2, shelf.zardobf, 1, 1100, { show: shows[3], buyer: 'zardfan22' });
  await sell(-2, shelf.pikabase, 1, 1500, { show: shows[3], buyer: 'pikapika' });
  await sell(-2, shelf.gardevoir, 1, 7600, { show: shows[3], buyer: 'mysticmia' });
  await sell(-2, shelf.iono, 1, 1100, { show: shows[3], buyer: 'tcgmom' });
  await sell(-1, shelf.squirtle, 1, 10500, { platform: 'ebay', buyer: 'ebay-buyer-554' });
  // Spending: supplies, shipping, promotion, plus a monthly bill.
  for (const [d, category, amount, vendor] of [
    [-52, 'supplies', 2499, 'Penny sleeves + toploaders'], [-40, 'shipping', 1899, 'Bubble mailers (100)'],
    [-29, 'ads', 1500, 'Whatnot show boost'], [-18, 'supplies', 3499, 'Ring light'], [-3, 'ads', 1000, 'Whatnot show boost'],
  ]) await call('POST', '/api/expenses', { date: day(d), category, amount_cents: amount, vendor });
  await call('POST', '/api/recurring', { category: 'overhead', amount_cents: 999, vendor: 'Card storage app', day: 1, start_month: day(-60).slice(0, 7) });

  // A mystery pack made from three cheap cards.
  const items = await call('GET', '/api/items?status=instock');
  const cheap = items.filter((i) => i.kind === 'single' && i.qty > 0 && i.price_cents <= 1600).slice(0, 3);
  if (cheap.length) await call('POST', '/api/packs', { name: 'Mystery Pack ⚡', price_cents: 1500, count: 1, components: cheap.map((i) => ({ item_id: i.id, qty: 1 })) });

  // Follower growth.
  const counts = { whatnot: [120, 168, 231, 309], tiktok: [410, 590, 880, 1240], instagram: [95, 120, 150, 188] };
  for (const [channel, list] of Object.entries(counts)) {
    for (const [i, followers] of list.entries()) await call('POST', '/api/channels', { date: day(-54 + i * 17), channel, followers });
  }

  // A teammate (helper) on the team.
  const inv = await call('POST', '/api/team/invites', { email: 'helper@cardshop.example', role: 'helper' });
  const helper = await account('helper@cardshop.example', 'Jordan');
  await helper('POST', `/api/invites/${inv.token}/accept`);

  // The shop page, live and listed.
  const featured = [shelf.zard151, shelf.pikaex, shelf.lugia, shelf.rayquaza, shelf.gardevoir, shelf.bulbasaur].map((i) => i.id);
  await call('PUT', '/api/storefront', {
    slug: 'lightning-card-co', published: true, listed: true, tagline: 'Live rips twice a week ⚡',
    bio: 'Pokémon singles, graded slabs and sealed. Fair prices, fast shipping, and a fun live chat. Come say hi!',
    avatar: '', links: { whatnot: '@lightningcardco', tiktok: '@lightningcardco', instagram: '@lightningcardco', youtube: '@lightningcardco' },
    featured, showPrices: true, tz: 'America/Los_Angeles',
  });

  // Some visitors and link taps, so the shop page stats have something to show.
  for (let i = 0; i < 46; i++) await fetch(`${BASE}/api/public/s/lightning-card-co`);
  for (const [key, n] of [['whatnot', 14], ['tiktok', 6], ['instagram', 3]]) {
    for (let i = 0; i < n; i++) await fetch(`${BASE}/api/public/s/lightning-card-co/go/${key}`, { redirect: 'manual' });
  }

  // Two more shops, so Discover has neighbours.
  for (const [email, name, shop, slug, tagline, offset] of [
    ['mia@cardshop.example', 'Mia', 'Rainbow Rare Breaks', 'rainbow-rare-breaks', 'Daily breaks, big hits 🌈', 1],
    ['sam@cardshop.example', 'Sam', 'Mint Condition Collectibles', 'mint-condition', 'Vintage WOTC and graded slabs', 5],
  ]) {
    const c = await account(email, name, { shop });
    await c('POST', '/api/shows', { title: 'Live breaks', date: day(offset), time: '20:00', platform: 'whatnot' });
    await c('PUT', '/api/storefront', { slug, published: true, listed: true, tagline, bio: '', avatar: '', links: { whatnot: `@${slug.replace(/-/g, '')}` }, featured: [], showPrices: true, tz: 'America/New_York' });
  }
  console.log('Demo shop ready: cards, a bulk lot, a pack, 13 sales, 4 past shows, 2 upcoming, a live shop page.');
}
