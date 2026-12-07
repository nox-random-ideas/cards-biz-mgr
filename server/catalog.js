// Pokémon card catalog lookups via TCGdex (https://tcgdex.dev): free, no key,
// stock images, and TCGplayer (USD) + Cardmarket (EUR) price snapshots.
// Every response is cached in SQLite so we stay fast and polite to the API.

const BASE = 'https://api.tcgdex.net/v2/en';
const TTL_SEARCH = 6 * 3600e3;
const TTL_CARD = 12 * 3600e3;
const VARIANT_ORDER = ['holofoil', 'normal', 'reverse-holofoil', '1st-edition-holofoil', '1st-edition', 'unlimited-holofoil', 'unlimited'];

const toCents = (v) => (typeof v === 'number' && Number.isFinite(v) ? Math.round(v * 100) : null);

export function normalizeCard(d) {
  if (!d || !d.id) return null;
  const tp = d.pricing?.tcgplayer || null;
  const cm = d.pricing?.cardmarket || null;
  const variants = [];
  if (tp) {
    for (const [key, v] of Object.entries(tp)) {
      if (!v || typeof v !== 'object' || !('marketPrice' in v || 'midPrice' in v || 'lowPrice' in v)) continue;
      variants.push({
        variant: key,
        marketCents: toCents(v.marketPrice),
        lowCents: toCents(v.lowPrice),
        midCents: toCents(v.midPrice),
        highCents: toCents(v.highPrice),
        productId: v.productId ?? null,
      });
    }
    variants.sort((a, b) => {
      const ia = VARIANT_ORDER.indexOf(a.variant); const ib = VARIANT_ORDER.indexOf(b.variant);
      return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
    });
  }
  const best = variants.find((v) => v.marketCents) || variants.find((v) => v.midCents) || null;
  const img = d.image || '';
  return {
    id: d.id,
    name: d.name || '',
    number: d.localId || '',
    setId: d.set?.id || '',
    setName: d.set?.name || '',
    setTotal: d.set?.cardCount?.official ?? null,
    rarity: d.rarity || '',
    category: d.category || '',
    image: img ? `${img}/high.webp` : '',
    imageSmall: img ? `${img}/low.webp` : '',
    marketCents: best ? (best.marketCents ?? best.midCents) : null,
    marketVariant: best?.variant || null,
    tcgplayer: tp ? { updated: tp.updated || null, variants } : null,
    cardmarket: cm ? {
      unit: cm.unit || 'EUR', updated: cm.updated || null,
      trendCents: toCents(cm.trend), avg30Cents: toCents(cm.avg30), lowCents: toCents(cm.low),
      trendHoloCents: toCents(cm['trend-holo']), avg30HoloCents: toCents(cm['avg30-holo']),
    } : null,
    tcgplayerUrl: best?.productId ? `https://www.tcgplayer.com/product/${best.productId}` : null,
  };
}

/** "125/197" -> { local: "125", total: 197 }, "TG05/TG30" -> { local: "TG05", total: null } */
export function parseNumber(raw) {
  const s = String(raw || '').trim().replace(/^#/, '');
  if (!s) return { local: '', total: null };
  const [a, b] = s.split('/').map((x) => x.trim());
  const total = b && /^\d+$/.test(b) ? Number(b) : null;
  return { local: a || '', total };
}

function norm(s) { return String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim(); }
function sameNumber(a, b) {
  if (!a || !b) return false;
  const x = String(a).toUpperCase(); const y = String(b).toUpperCase();
  if (x === y) return true;
  const nx = x.replace(/^0+/, ''); const ny = y.replace(/^0+/, '');
  return nx !== '' && nx === ny;
}

export function createCatalog({ db, fetchImpl = globalThis.fetch, timeoutMs = 10000 }) {
  db.exec(`CREATE TABLE IF NOT EXISTS catalog_cache (key TEXT PRIMARY KEY, json TEXT NOT NULL, fetched_at INTEGER NOT NULL)`);
  const getCache = db.prepare('SELECT json, fetched_at FROM catalog_cache WHERE key = ?');
  const putCache = db.prepare('INSERT INTO catalog_cache (key, json, fetched_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET json = excluded.json, fetched_at = excluded.fetched_at');

  async function getJson(path, ttl) {
    const hit = getCache.get(path);
    if (hit && Date.now() - hit.fetched_at < ttl) return JSON.parse(hit.json);
    try {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), timeoutMs);
      const res = await fetchImpl(BASE + path, { signal: ctrl.signal, headers: { accept: 'application/json' } });
      clearTimeout(t);
      if (res.status === 404) return null;
      if (!res.ok) throw new Error(`Card database answered ${res.status}`);
      const data = await res.json();
      putCache.run(path, JSON.stringify(data), Date.now());
      return data;
    } catch (e) {
      if (hit) return JSON.parse(hit.json); // stale beats nothing
      // A friendly, expected failure (shown as-is), not a server bug.
      throw Object.assign(new Error("Couldn't reach the card database. Try again in a minute."), { status: 502, expose: true });
    }
  }

  async function card(id) {
    if (!/^[A-Za-z0-9._-]+$/.test(String(id))) return null;
    return normalizeCard(await getJson(`/cards/${encodeURIComponent(id)}`, TTL_CARD));
  }

  // TCG Pocket (the phone game) cards share the catalog but can't be bought or sold.
  const isDigital = (id) => /^(A\d|P-A)/i.test(String(id));

  async function details(briefs, limit) {
    const real = briefs.filter((b) => !isDigital(b.id));
    const out = await Promise.all(real.slice(0, limit).map((b) => card(b.id).catch(() => null)));
    return out.filter(Boolean);
  }

  /** Free-text search: "charizard", "charizard ex 125", "pikachu 25/102" */
  async function search(query, { limit = 12 } = {}) {
    const q = String(query || '').trim().slice(0, 80);
    if (q.length < 2) return [];
    // Split a trailing card number off the name if present.
    const m = q.match(/^(.*?)[\s#]+([A-Za-z]{0,4}\d{1,4}(?:\/[A-Za-z]{0,4}\d{1,4})?)$/);
    const name = (m ? m[1] : q).trim();
    const num = m ? parseNumber(m[2]) : { local: '', total: null };
    const params = new URLSearchParams({ name, 'pagination:itemsPerPage': '100' });
    if (num.local) params.set('localId', num.local.replace(/^0+(?=\d)/, ''));
    let briefs = (await getJson(`/cards?${params}`, TTL_SEARCH)) || [];
    if (num.local) briefs = briefs.filter((b) => sameNumber(b.localId, num.local));
    // Exact name matches first, then newest-looking ids (images present).
    const n = norm(name);
    briefs.sort((a, b) => (norm(b.name) === n) - (norm(a.name) === n) || Boolean(b.image) - Boolean(a.image));
    let cards = await details(briefs, limit);
    if (num.total) cards = cards.sort((a, b) => (b.setTotal === num.total) - (a.setTotal === num.total));
    return cards;
  }

  /** Best catalog matches for what the AI read off a card. */
  async function match(ai, { limit = 5 } = {}) {
    const name = String(ai.name || '').trim();
    if (!name) return [];
    const { local, total } = parseNumber(ai.card_number);
    const candidates = new Map();
    if (local) {
      const p = new URLSearchParams({ name: `eq:${name}`, localId: local, 'pagination:itemsPerPage': '30' });
      for (const b of (await getJson(`/cards?${p}`, TTL_SEARCH)) || []) candidates.set(b.id, b);
    }
    if (candidates.size < 3) {
      const p = new URLSearchParams({ name, 'pagination:itemsPerPage': '100' });
      const all = (await getJson(`/cards?${p}`, TTL_SEARCH)) || [];
      const withNum = local ? all.filter((b) => sameNumber(b.localId, local)) : [];
      for (const b of [...withNum, ...all]) { if (candidates.size >= 12) break; candidates.set(b.id, b); }
    }
    const cards = await details([...candidates.values()], 12);
    const setN = norm(ai.set_name);
    const score = (c) => {
      let s = 0;
      if (norm(c.name) === norm(name)) s += 4;
      if (local && sameNumber(c.number, local)) s += 5;
      if (total && c.setTotal === total) s += 3;
      if (setN && norm(c.setName) === setN) s += 4;
      else if (setN && (norm(c.setName).includes(setN) || setN.includes(norm(c.setName)))) s += 2;
      if (c.image) s += 1;
      return s;
    };
    return cards.map((c) => ({ ...c, score: score(c) })).sort((a, b) => b.score - a.score).slice(0, limit);
  }

  return { search, card, match };
}
