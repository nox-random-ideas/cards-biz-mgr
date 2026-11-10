// Deal finder: searches card marketplaces with Firecrawl and reads a listing's real price.
// Paid with shop credits (search is cheap, reading one listing's price costs a bit more).
// Failed or empty results give the credits back.
import express from 'express';
import { z } from 'zod';

// Only real listing pages from these marketplaces (no category pages, blogs or price guides).
const LISTING = [
  { source: 'eBay', host: /(^|\.)ebay\.com$/, path: /^\/itm\/\d+/ },
  { source: 'Whatnot', host: /(^|\.)whatnot\.com$/, path: /^\/listing\/[A-Za-z0-9=_-]+/ },
  { source: 'TCGplayer', host: /(^|\.)tcgplayer\.com$/, path: /^\/product\/\d+/ },
  { source: 'Mercari', host: /(^|\.)mercari\.com$/, path: /^\/(us\/)?item\/[A-Za-z0-9]+/ },
];
const DOMAINS = ['ebay.com', 'whatnot.com', 'tcgplayer.com', 'mercari.com'];

export function listingInfo(raw) {
  let u;
  try { u = new URL(String(raw)); } catch { return null; }
  if (u.protocol !== 'https:') return null;
  const hit = LISTING.find((l) => l.host.test(u.hostname) && l.path.test(u.pathname));
  if (!hit) return null;
  // Drop tracking parameters so the same listing is recognised (and cached) once.
  return { source: hit.source, url: `https://${u.hostname}${u.pathname}` };
}

/** "$8.00", "$1,234.50" in a search snippet → cents (only the first, and only if it looks like one price). */
export function snippetPriceCents(text) {
  const all = [...String(text || '').matchAll(/\$\s?(\d{1,3}(?:,\d{3})*|\d+)(\.\d{2})?(?!\d)/g)];
  if (!all.length) return null;
  const [, whole, frac] = all[0];
  const cents = Number(whole.replace(/,/g, '')) * 100 + (frac ? Number(frac.slice(1)) : 0);
  return cents > 0 && cents < 10_000_000 ? cents : null;
}

const PRICE_SCHEMA = {
  type: 'object',
  properties: {
    price_usd: { type: ['number', 'null'], description: 'Current buy-now price (or current bid) of the item in US dollars, without shipping. null if not shown.' },
    shipping_usd: { type: ['number', 'null'], description: 'Shipping cost in US dollars, 0 if free, null if not shown.' },
    is_available: { type: 'boolean', description: 'true if it can still be bought right now (not sold or ended).' },
    is_auction: { type: 'boolean' },
    is_graded: { type: 'boolean' },
    grade: { type: 'string', description: 'Grading company and grade, e.g. PSA 10; empty if raw.' },
    is_single_card: { type: 'boolean', description: 'true if this is one ordinary-size card (not a lot, jumbo/oversized card, or sealed product).' },
    condition: { type: 'string' },
  },
  required: ['price_usd', 'is_available', 'is_graded', 'is_single_card'],
};

class DealError extends Error { constructor(m, s = 400) { super(m); this.status = s; } }

/**
 * @param {object} o
 * @param {string} o.firecrawlKey   our Firecrawl key (env FIRECRAWL_API_KEY)
 * @param {number} o.creditMicro    what one Firecrawl credit costs us, in micro-dollars (for the admin's cost view)
 */
export function createFirecrawl({ firecrawlKey, fetchImpl = fetch, creditMicro = 5300 }) {
  const cache = new Map(); // listing price reads, shared (it's public web data): url → { at, data }
  async function call(path, body, timeoutMs) {
    let res;
    try {
      res = await fetchImpl(`https://api.firecrawl.dev/v2${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${firecrawlKey}` },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch { throw new DealError("Couldn't reach the marketplaces right now. Try again in a minute.", 502); }
    let json = null;
    try { json = await res.json(); } catch { /* not JSON */ }
    if (res.status === 429) throw new DealError('Lots of searches right now. Try again in a minute.', 429);
    if (res.status === 402) { console.error('Firecrawl account is out of credits'); throw new DealError("The deal finder is resting. We've been told. Try again later.", 503); }
    if (!res.ok || !json?.success) { console.error('Firecrawl error', res.status, json?.error); throw new DealError("The search didn't work this time. Try again.", 502); }
    return json;
  }
  return {
    enabled: () => Boolean(firecrawlKey),
    costMicro: (fcCredits) => Math.round((Number(fcCredits) || 0) * creditMicro),
    async search(query) {
      const j = await call('/search', { query, limit: 10, includeDomains: DOMAINS, country: 'US', timeout: 25000 }, 30000);
      return { results: Array.isArray(j.data?.web) ? j.data.web : [], fcCredits: j.creditsUsed ?? 2 };
    },
    async listingPrice(url) {
      const hit = cache.get(url);
      if (hit && Date.now() - hit.at < 3600e3) return { ...hit.data, cached: true, fcCredits: 0 };
      const j = await call('/scrape', {
        url, onlyMainContent: true, maxAge: 3600000, timeout: 40000,
        formats: [{ type: 'json', schema: PRICE_SCHEMA, prompt: 'Extract the price and details of this trading card listing.' }],
      }, 45000);
      const data = j.data?.json || null;
      const fcCredits = j.data?.metadata?.creditsUsed ?? 5;
      // Remember empty pages too, so asking again costs nobody anything.
      cache.set(url, { at: Date.now(), data: data || {} }); if (cache.size > 2000) cache.delete(cache.keys().next().value);
      return { ...(data || {}), cached: false, fcCredits, empty: !data };
    },
  };
}

/** Shop-level routes: search listings for a card, and read one listing's exact price. */
export function createDeals({ db, catalog, billing, shopId, firecrawl }) {
  const r = express.Router();
  const h = (fn) => async (req, res, next) => {
    try { await fn(req, res); } catch (e) {
      if (e instanceof DealError || e?.code === 'NO_CREDITS') return res.status(e.status || 400).json({ error: e.message, code: e.code });
      next(e);
    }
  };
  const ready = () => { if (!firecrawl.enabled()) throw new DealError("The deal finder isn't switched on yet.", 503); };

  /** Charge, run, and give the credits back if it fails or finds nothing useful. */
  // Searches that find nothing are free, up to this many a day per shop (they still cost us).
  const FREE_MISSES_PER_DAY = 10;
  async function paid(req, feature, fn) {
    const use = billing.charge({ shopId, userId: req.user.id, feature });
    try {
      const out = await fn(use);
      let refund = out.refund;
      if (refund && out.miss) {
        refund = billing.freeMissesToday(shopId, ['dealSearch', 'dealPrice']) < FREE_MISSES_PER_DAY ? `free miss: ${refund}` : '';
      }
      if (refund) billing.refund(use.id, refund);
      return { ...out.body, credits: refund ? 0 : use.credits, balance: billing.balance(shopId) };
    } catch (e) { billing.refund(use.id, 'failed'); throw e; }
  }

  r.get('/deals/status', (req, res) => res.json({ enabled: firecrawl.enabled(), prices: { search: billing.price('dealSearch'), price: billing.price('dealPrice') }, balance: billing.balance(shopId) }));

  const searchSchema = z.object({
    catalog_id: z.string().trim().max(60).optional(),
    query: z.string().trim().max(120).optional(),
  }).refine((b) => b.catalog_id || (b.query && b.query.length >= 2), 'Type a card name to search for.');

  r.post('/deals/search', h(async (req, res) => {
    ready();
    const p = searchSchema.safeParse(req.body ?? {});
    if (!p.success) throw new DealError(p.error.issues[0].message);
    let card = null;
    if (p.data.catalog_id) {
      card = await catalog.card(p.data.catalog_id).catch(() => null);
      if (!card) throw new DealError('Card not found.', 404);
    }
    const query = card
      ? `Pokemon ${card.name} ${card.number}${card.setTotal ? `/${card.setTotal}` : ''} ${card.setName}`
      : `Pokemon card ${p.data.query}`;
    const out = await paid(req, 'dealSearch', async (use) => {
      const { results, fcCredits } = await firecrawl.search(query);
      billing.setCost(use.id, firecrawl.costMicro(fcCredits));
      const seen = new Set();
      const listings = [];
      for (const x of results) {
        const info = listingInfo(x.url);
        if (!info || seen.has(info.url)) continue;
        seen.add(info.url);
        listings.push({
          url: info.url, source: info.source,
          title: String(x.title || '').slice(0, 160),
          snippet: String(x.description || '').slice(0, 300),
          snippetCents: snippetPriceCents(`${x.title || ''} ${x.description || ''}`),
        });
      }
      return { body: { query, listings, marketCents: card?.marketCents ?? null }, refund: listings.length ? '' : 'no listings found', miss: !listings.length };
    });
    db.prepare("INSERT INTO ai_usage (date, feature, model, ok, note, via, credits) VALUES (?, 'deals', 'Firecrawl search', 1, ?, 'credits', ?)")
      .run(new Date().toISOString().slice(0, 10), `${out.listings.length} listing(s)`, out.credits);
    res.json(out);
  }));

  r.post('/deals/price', h(async (req, res) => {
    ready();
    const info = listingInfo(req.body?.url);
    if (!info) throw new DealError('That link is not a listing we can check.');
    const out = await paid(req, 'dealPrice', async (use) => {
      const d = await firecrawl.listingPrice(info.url);
      billing.setCost(use.id, firecrawl.costMicro(d.fcCredits));
      const price = Number.isFinite(d.price_usd) && d.price_usd > 0 ? Math.round(d.price_usd * 100) : null;
      const shipping = Number.isFinite(d.shipping_usd) && d.shipping_usd >= 0 ? Math.round(d.shipping_usd * 100) : null;
      const body = {
        url: info.url, source: info.source, priceCents: price, shippingCents: shipping,
        available: d.is_available !== false, auction: Boolean(d.is_auction), graded: Boolean(d.is_graded),
        grade: String(d.grade || '').slice(0, 40), single: d.is_single_card !== false, condition: String(d.condition || '').slice(0, 60),
      };
      // Free when we had it already, or when no price could be read.
      return { body, refund: d.cached ? 'already checked recently' : price == null ? 'no price found' : '', miss: !d.cached && price == null };
    });
    db.prepare("INSERT INTO ai_usage (date, feature, model, ok, note, via, credits) VALUES (?, 'deals', 'Firecrawl price', ?, ?, 'credits', ?)")
      .run(new Date().toISOString().slice(0, 10), out.priceCents != null ? 1 : 0, info.source, out.credits);
    res.json(out);
  }));

  return r;
}
