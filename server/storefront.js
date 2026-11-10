// Storefront: a public page for each shop (link in bio) with its channels, upcoming live shows
// and featured cards; a public "Discover" list of shops; visit + click counts; and referral credits.
// Public pages only ever show what the shop chose to publish (never costs, notes or team details).
import express from 'express';
import fs from 'node:fs';
import { z } from 'zod';
import { photoPath } from './photos.js';
import { getSettings } from './db.js';

export const STOREFRONT_GLOBAL_SCHEMA = `
CREATE TABLE IF NOT EXISTS storefronts (
  shop_id INTEGER PRIMARY KEY REFERENCES shops(id) ON DELETE CASCADE,
  slug TEXT NOT NULL UNIQUE,
  published INTEGER NOT NULL DEFAULT 0,
  listed INTEGER NOT NULL DEFAULT 1,
  name TEXT NOT NULL DEFAULT '',
  tagline TEXT NOT NULL DEFAULT '',
  avatar TEXT NOT NULL DEFAULT '',
  next_show TEXT,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS referrals (
  referred_hash TEXT PRIMARY KEY,           -- keyed hash of the new owner's email (once per person)
  referrer_shop_id INTEGER,
  at TEXT NOT NULL DEFAULT (datetime('now')),
  credited INTEGER NOT NULL DEFAULT 0
);
`;
const SHOP_SCHEMA = `
CREATE TABLE IF NOT EXISTS storefront (id INTEGER PRIMARY KEY CHECK (id = 1), json TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS storefront_stats (date TEXT NOT NULL, kind TEXT NOT NULL, key TEXT NOT NULL DEFAULT '', n INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (date, kind, key));
`;

// Where people can follow or buy. Handles ("@name") are turned into links; pasted links must be on that site.
export const CHANNELS = {
  whatnot: { label: 'Whatnot', host: /(^|\.)whatnot\.com$/, handle: (h) => `https://www.whatnot.com/user/${h}`, live: true },
  tiktok: { label: 'TikTok', host: /(^|\.)tiktok\.com$/, handle: (h) => `https://www.tiktok.com/@${h}`, live: true },
  youtube: { label: 'YouTube', host: /(^|\.)(youtube\.com|youtu\.be)$/, handle: (h) => `https://www.youtube.com/@${h}`, live: true },
  twitch: { label: 'Twitch', host: /(^|\.)twitch\.tv$/, handle: (h) => `https://www.twitch.tv/${h}`, live: true },
  instagram: { label: 'Instagram', host: /(^|\.)instagram\.com$/, handle: (h) => `https://www.instagram.com/${h}`, live: true },
  facebook: { label: 'Facebook', host: /(^|\.)(facebook\.com|fb\.com)$/, handle: (h) => `https://www.facebook.com/${h}` },
  x: { label: 'X', host: /(^|\.)(x\.com|twitter\.com)$/, handle: (h) => `https://x.com/${h}` },
  ebay: { label: 'eBay store', host: /(^|\.)ebay\.com$/, handle: (h) => `https://www.ebay.com/usr/${h}` },
  discord: { label: 'Discord', host: /(^|\.)(discord\.gg|discord\.com)$/, handle: null },
  website: { label: 'Website', host: null, handle: null },
};
const SHOW_PLATFORM_CHANNEL = { whatnot: 'whatnot', tiktok: 'tiktok', youtube: 'youtube', twitch: 'twitch', instagram: 'instagram', ebay: 'ebay', facebook: 'facebook' };

export class StoreError extends Error { constructor(m, s = 400) { super(m); this.status = s; } }

/** A handle or pasted link → a safe https link on the right site ('' if empty). */
export function normalizeLink(key, input) {
  const ch = CHANNELS[key];
  const v = String(input ?? '').trim();
  if (!v) return '';
  if (/^https?:\/\//i.test(v) || /^[a-z0-9-]+(\.[a-z0-9-]+)+\//i.test(v) || (!ch.handle && /\./.test(v))) {
    let u;
    try { u = new URL(/^https?:\/\//i.test(v) ? v : `https://${v}`); } catch { throw new StoreError(`That ${ch.label} link doesn't look right.`); }
    u.protocol = 'https:';
    if (u.username || u.password || (u.port && u.port !== '443')) throw new StoreError(`That ${ch.label} link doesn't look right.`);
    if (ch.host && !ch.host.test(u.hostname)) throw new StoreError(`That isn't a ${ch.label} link. Paste your ${ch.label} profile link or just your @name.`);
    if (!/\./.test(u.hostname) || /^(localhost|\d+\.\d+\.\d+\.\d+)$/.test(u.hostname)) throw new StoreError(`That ${ch.label} link doesn't look right.`);
    return u.href.slice(0, 300);
  }
  if (!ch.handle) throw new StoreError(`Paste your full ${ch.label} link (starting with https://).`);
  const h = v.replace(/^@/, '');
  if (!/^[A-Za-z0-9._-]{1,40}$/.test(h)) throw new StoreError(`That ${ch.label} name has characters it can't have.`);
  return ch.handle(h);
}

const RESERVED = new Set(['admin', 'api', 'app', 'discover', 'settings', 'login', 'signup', 'help', 'support', 'about', 'terms', 'privacy', 'cookies', 'disclaimer', 'shop', 'shops', 'store', 'cardshop', 'cardshophq', 'official', 'team', 'staff', 'www', 'new']);
export function slugError(slug) {
  if (!/^[a-z0-9](?:[a-z0-9-]{1,28})[a-z0-9]$/.test(slug)) return 'Use 3 to 30 letters, numbers or dashes (no dash at the start or end).';
  if (/--/.test(slug)) return "Two dashes in a row aren't allowed.";
  if (RESERVED.has(slug)) return 'That name is taken. Try another.';
  return '';
}
export const slugify = (s) => String(s || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/['’]/g, '')
  .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30).replace(/-+$/g, '');

function validTz(tz) {
  try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); return true; } catch { return false; }
}
const todayIn = (tz) => new Intl.DateTimeFormat('en-CA', { timeZone: validTz(tz) ? tz : 'UTC', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());

const DEFAULT_CONTENT = { tagline: '', bio: '', avatar: '', links: {}, featured: [], showPrices: true, tz: 'America/Los_Angeles' };

// ---------------------------------------------------------------------------
// Per shop: the owner's editor.
// ---------------------------------------------------------------------------
export function createStorefront({ g, db, shopId, photosDir }) {
  db.exec(SHOP_SCHEMA);
  const r = express.Router();
  const h = (fn) => (req, res, next) => {
    try { fn(req, res); } catch (e) {
      if (e instanceof StoreError) return res.status(e.status).json({ error: e.message });
      next(e);
    }
  };
  const content = () => {
    try { return { ...DEFAULT_CONTENT, ...JSON.parse(db.prepare('SELECT json FROM storefront WHERE id = 1').get()?.json || '{}') }; } catch { return { ...DEFAULT_CONTENT }; }
  };
  const row = () => g.prepare('SELECT * FROM storefronts WHERE shop_id = ?').get(shopId);
  const shopName = () => g.prepare('SELECT name FROM shops WHERE id = ?').get(shopId)?.name || 'My Card Shop';

  function suggestSlug() {
    const base = slugify(shopName()) || 'my-card-shop';
    let s = base.length >= 3 ? base : `${base}-cards`;
    if (slugError(s)) s = 'card-shop';
    for (let i = 0; i < 50; i++) {
      const tryS = i ? `${s.slice(0, 26)}-${i + 1}` : s;
      if (!g.prepare('SELECT 1 FROM storefronts WHERE slug = ?').get(tryS) && !slugError(tryS)) return tryS;
    }
    return `shop-${shopId}`;
  }

  function stats() {
    const since = new Date(Date.now() - 29 * 864e5).toISOString().slice(0, 10);
    const views = db.prepare("SELECT COALESCE(SUM(n),0) AS n FROM storefront_stats WHERE kind = 'view' AND date >= ?").get(since).n;
    const clicks = db.prepare("SELECT key, SUM(n) AS n FROM storefront_stats WHERE kind = 'click' AND date >= ? GROUP BY key ORDER BY n DESC").all(since);
    const referrals = g.prepare('SELECT COUNT(*) AS n FROM referrals WHERE referrer_shop_id = ?').get(shopId).n;
    return { views30: views, clicks30: clicks, referrals };
  }

  function view() {
    const rw = row();
    const c = content();
    const ids = c.featured.filter((x) => Number.isInteger(x));
    const items = ids.length ? db.prepare(`SELECT id, name, set_name, card_number, condition, kind, qty, price_cents, image_url, photos FROM items WHERE id IN (${ids.map(() => '?').join(',')})`).all(...ids) : [];
    const byId = new Map(items.map((i) => [i.id, i]));
    return {
      slug: rw?.slug || suggestSlug(), saved: Boolean(rw), published: Boolean(rw?.published), listed: rw ? Boolean(rw.listed) : true,
      name: shopName(), ...c, featuredItems: ids.map((id) => byId.get(id)).filter(Boolean).map((i) => ({ ...i, photos: undefined, photo: firstPhoto(i) })),
      channels: Object.fromEntries(Object.entries(CHANNELS).map(([k, v]) => [k, { label: v.label, handle: Boolean(v.handle) }])),
      stats: stats(),
    };
  }

  r.get('/storefront', h((req, res) => res.json(view())));

  const schema = z.object({
    slug: z.string().trim().toLowerCase().max(40),
    published: z.boolean(),
    listed: z.boolean(),
    tagline: z.string().trim().max(80),
    bio: z.string().trim().max(400),
    avatar: z.string().max(80).default(''),
    links: z.record(z.string(), z.string().max(300)).default({}),
    featured: z.array(z.number().int().positive()).max(12).default([]),
    showPrices: z.boolean().default(true),
    tz: z.string().max(60).default('America/Los_Angeles'),
  });
  // Saves everything that's valid, and reports what isn't (so one bad link never blocks the rest).
  r.put('/storefront', h((req, res) => {
    const p = schema.safeParse(req.body ?? {});
    if (!p.success) throw new StoreError(p.error.issues[0].path[0] === 'featured' ? 'You can feature up to 12 cards.' : 'Please check the storefront details.');
    const d = p.data;
    const prev = row();
    const problems = {};
    let slug = d.slug;
    const err = slugError(slug);
    const taken = err ? null : g.prepare('SELECT shop_id FROM storefronts WHERE slug = ?').get(slug);
    if (err || (taken && taken.shop_id !== shopId)) {
      problems.slug = err || 'That link is taken. Try another.';
      slug = prev?.slug || suggestSlug();
    }
    const old = content();
    const links = {};
    for (const [k, v] of Object.entries(d.links)) {
      if (!Object.hasOwn(CHANNELS, k)) continue;
      try { const url = normalizeLink(k, v); if (url) links[k] = url; } catch (e) {
        if (!(e instanceof StoreError)) throw e;
        problems[`links.${k}`] = e.message;
        if (old.links[k]) links[k] = old.links[k]; // keep the last good one
      }
    }
    let avatar = d.avatar;
    if (avatar && !photoPath(photosDir, avatar)) { problems.avatar = 'Please pick the photo again.'; avatar = old.avatar; }
    const tz = validTz(d.tz) ? d.tz : 'UTC';
    const featured = [...new Set(d.featured)];
    let published = d.published;
    if (published && !Object.keys(links).length) {
      if (prev?.published && Object.keys(old.links).length) {
        // A live page always keeps a way to reach the shop: put the last saved links back.
        Object.assign(links, old.links);
        problems.links = 'Keep at least one place people can find you while your page is live (or tap Hide page).';
      } else {
        published = false;
        problems.links = problems.links || Object.entries(problems).find(([k]) => k.startsWith('links.'))?.[1]
          || 'Add at least one place people can find you (like Whatnot or TikTok) before going live.';
      }
    }
    const c = { tagline: d.tagline, bio: d.bio, avatar, links, featured, showPrices: d.showPrices, tz };
    db.prepare('INSERT INTO storefront (id, json) VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET json = excluded.json').run(JSON.stringify(c));
    g.prepare(`INSERT INTO storefronts (shop_id, slug, published, listed, name, tagline, avatar, next_show, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
      ON CONFLICT(shop_id) DO UPDATE SET slug = excluded.slug, published = excluded.published, listed = excluded.listed, name = excluded.name,
      tagline = excluded.tagline, avatar = excluded.avatar, next_show = excluded.next_show, updated_at = excluded.updated_at`)
      .run(shopId, slug, published ? 1 : 0, d.listed ? 1 : 0, shopName(), d.tagline, avatar ? avatar.split('/').pop() : '', nextShow(db, tz));
    res.json({ ...view(), problems });
  }));

  // Hiding the page always works, whatever else is half-typed.
  r.post('/storefront/hide', h((req, res) => {
    g.prepare("UPDATE storefronts SET published = 0, updated_at = datetime('now') WHERE shop_id = ?").run(shopId);
    res.json(view());
  }));

  // Keep "next live show" on Discover up to date when shows are added, moved, finished or deleted.
  r.use('/shows', (req, res, next) => {
    if (req.method !== 'GET') {
      res.on('finish', () => {
        if (res.statusCode >= 400) return;
        try { g.prepare('UPDATE storefronts SET next_show = ? WHERE shop_id = ?').run(nextShow(db, content().tz), shopId); } catch { /* shop gone */ }
      });
    }
    next();
  });

  return r;
}

function firstPhoto(item) {
  try { const p = JSON.parse(item.photos || '[]'); return typeof p[0] === 'string' ? p[0] : ''; } catch { return ''; }
}
function nextShow(db, tz) {
  const s = db.prepare("SELECT date, time FROM shows WHERE status = 'planned' AND date >= ? ORDER BY date, time LIMIT 1").get(todayIn(tz));
  return s ? `${s.date} ${s.time || ''}`.trim() : null;
}

// ---------------------------------------------------------------------------
// Public pages (no sign-in).
// ---------------------------------------------------------------------------
export function createPublic({ g, registry }) {
  const r = express.Router();
  const pub = (slug) => g.prepare('SELECT s.*, sh.name AS shop_name FROM storefronts s JOIN shops sh ON sh.id = s.shop_id WHERE s.slug = ? AND s.published = 1').get(String(slug || '').toLowerCase());
  const count = (db, kind, key = '') => {
    try {
      db.prepare('INSERT INTO storefront_stats (date, kind, key, n) VALUES (?, ?, ?, 1) ON CONFLICT(date, kind, key) DO UPDATE SET n = n + 1')
        .run(new Date().toISOString().slice(0, 10), kind, key);
    } catch { /* stats never break the page */ }
  };
  const shopOf = (row) => { const s = registry.get(row.shop_id); s.db.exec(SHOP_SCHEMA); return s; };
  const contentOf = (db) => {
    try { return { ...DEFAULT_CONTENT, ...JSON.parse(db.prepare('SELECT json FROM storefront WHERE id = 1').get()?.json || '{}') }; } catch { return { ...DEFAULT_CONTENT }; }
  };
  const img = (slug, url) => (url ? `/api/public/s/${slug}/img/${String(url).split('/').pop()}` : '');
  const yesterday = () => new Date(Date.now() - 864e5).toISOString().slice(0, 10);
  const card = (row) => ({ slug: row.slug, name: row.name || row.shop_name, tagline: row.tagline, avatar: row.avatar ? `/api/public/s/${row.slug}/img/${row.avatar}` : '', nextShow: row.next_show && row.next_show.slice(0, 10) >= yesterday() ? row.next_show : null });

  /** Everything a storefront page shows. Exported for the link-preview tags too. */
  function pageData(row, { countView = false } = {}) {
    const { db } = shopOf(row);
    const c = contentOf(db);
    if (countView) count(db, 'view');
    const today = todayIn(c.tz);
    const shows = db.prepare("SELECT title, date, time, platform FROM shows WHERE status = 'planned' AND date >= ? ORDER BY date, time LIMIT 5").all(today);
    const ids = c.featured.filter((x) => Number.isInteger(x));
    const items = ids.length ? db.prepare(`SELECT id, name, set_name, card_number, condition, kind, price_cents, image_url, photos FROM items WHERE qty > 0 AND id IN (${ids.map(() => '?').join(',')})`).all(...ids) : [];
    const order = new Map(ids.map((id, i) => [id, i]));
    items.sort((a, b) => order.get(a.id) - order.get(b.id));
    const linkKeys = Object.keys(CHANNELS).filter((k) => Object.hasOwn(c.links, k) && typeof c.links[k] === 'string');
    const go = (k) => `/api/public/s/${row.slug}/go/${k}`;
    const liveKey = linkKeys.find((k) => CHANNELS[k].live) || linkKeys[0] || null;
    const next = shows[0] ? `${shows[0].date} ${shows[0].time || ''}`.trim() : null;
    if (next !== row.next_show) g.prepare('UPDATE storefronts SET next_show = ? WHERE shop_id = ?').run(next, row.shop_id);
    const more = g.prepare('SELECT * FROM storefronts WHERE published = 1 AND listed = 1 AND shop_id != ? ORDER BY random() LIMIT 3').all(row.shop_id);
    return {
      slug: row.slug, name: row.name || row.shop_name, tagline: c.tagline, bio: c.bio, avatar: img(row.slug, c.avatar), tz: c.tz, currency: getSettings(db).currency || 'USD',
      links: linkKeys.map((k) => ({ key: k, label: CHANNELS[k].label, url: go(k) })),
      live: liveKey ? { key: liveKey, label: CHANNELS[liveKey].label, url: go(liveKey) } : null,
      shows: shows.map((s) => {
        const k = SHOW_PLATFORM_CHANNEL[s.platform] && c.links[SHOW_PLATFORM_CHANNEL[s.platform]] ? SHOW_PLATFORM_CHANNEL[s.platform] : liveKey;
        return { title: s.title, date: s.date, time: s.time, where: k ? CHANNELS[k].label : '', url: k ? go(k) : null };
      }),
      featured: items.map((i) => {
        const photo = firstPhoto(i);
        return {
          id: i.id, name: i.name, set: i.set_name, number: i.card_number, condition: i.kind === 'single' || i.kind === 'graded' ? i.condition : '',
          price: c.showPrices && i.price_cents > 0 ? i.price_cents : null,
          image: photo ? img(row.slug, photo) : /^https:\/\//.test(i.image_url) ? i.image_url : '',
        };
      }),
      more: more.map(card),
    };
  }

  r.get('/public/s/:slug', (req, res) => {
    const row = pub(req.params.slug);
    if (!row) return res.status(404).json({ error: "This shop page isn't available." });
    res.setHeader('Cache-Control', 'no-store');
    res.json(pageData(row, { countView: true }));
  });

  // A tap on one of the shop's links: count it, then send the visitor on.
  r.get('/public/s/:slug/go/:key', (req, res) => {
    const row = pub(req.params.slug);
    const key = String(req.params.key);
    if (!row || !Object.hasOwn(CHANNELS, key)) return res.redirect(302, '/discover');
    const { db } = shopOf(row);
    const links = contentOf(db).links;
    const url = Object.hasOwn(links, key) && typeof links[key] === 'string' ? links[key] : '';
    if (!url) return res.redirect(302, `/s/${row.slug}`);
    count(db, 'click', key);
    res.setHeader('Cache-Control', 'no-store');
    res.redirect(302, url);
  });

  // Only the photos the shop chose to show: its picture and its featured cards' first photos.
  r.get('/public/s/:slug/img/:name', (req, res) => {
    const row = pub(req.params.slug);
    if (!row) return res.status(404).end();
    const { db, photosDir } = shopOf(row);
    const c = contentOf(db);
    const name = String(req.params.name);
    const allowed = new Set();
    if (c.avatar) allowed.add(c.avatar.split('/').pop());
    const ids = c.featured.filter((x) => Number.isInteger(x));
    if (ids.length) {
      for (const i of db.prepare(`SELECT photos FROM items WHERE qty > 0 AND id IN (${ids.map(() => '?').join(',')})`).all(...ids)) {
        const p = firstPhoto(i); if (p) allowed.add(p.split('/').pop());
      }
    }
    const file = photoPath(photosDir, name);
    if (!allowed.has(name) || !file || !fs.existsSync(file)) return res.status(404).end();
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.sendFile(file);
  });

  r.get('/public/discover', (req, res) => {
    const rows = g.prepare(`SELECT * FROM storefronts WHERE published = 1 AND listed = 1
      ORDER BY (next_show IS NULL OR next_show < date('now', '-1 day')), next_show, updated_at DESC LIMIT 60`).all();
    res.setHeader('Cache-Control', 'no-store');
    res.json(rows.map(card));
  });

  return { router: r, pageData, published: pub };
}

// ---------------------------------------------------------------------------
// Referrals: a new owner who came from a storefront earns that shop bonus credits (once per person).
// ---------------------------------------------------------------------------
export function recordReferral({ g, billing, slug, user, newShopId, credits = 50, monthlyCap = 10 }) {
  if (!slug || !billing) return null;
  const ref = g.prepare('SELECT shop_id FROM storefronts WHERE slug = ? AND published = 1').get(String(slug).toLowerCase());
  if (!ref || ref.shop_id === newShopId) return null;
  // No bonus for referring yourself (any shop you're already part of).
  if (g.prepare('SELECT 1 FROM memberships WHERE shop_id = ? AND user_id = ?').get(ref.shop_id, user.id)) return null;
  return g.transaction(() => {
    const ins = g.prepare('INSERT OR IGNORE INTO referrals (referred_hash, referrer_shop_id) VALUES (?, ?)').run(billing.emailHash(user.email), ref.shop_id);
    if (!ins.changes) return null;
    const recent = g.prepare("SELECT COUNT(*) AS n FROM referrals WHERE referrer_shop_id = ? AND credited = 1 AND at >= datetime('now', '-30 days')").get(ref.shop_id).n;
    if (recent >= monthlyCap) return { credited: false };
    g.prepare('UPDATE referrals SET credited = 1 WHERE referred_hash = ?').run(billing.emailHash(user.email));
    billing.referralBonus({ shopId: ref.shop_id, credits, note: 'A new shop joined from your storefront 🎉' });
    return { credited: true, shopId: ref.shop_id };
  })();
}
