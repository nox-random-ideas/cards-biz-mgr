// Accounts, shops, team roles, invitations, consent records and privacy rights.
// Everything here lives in the global database. Each shop's business data lives
// in its own SQLite file (see ShopRegistry) so shops can never see each other.
import express from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { z } from 'zod';
import { openDb, getSettings } from './db.js';
import { BillingError } from './billing.js';
import { recordReferral } from './storefront.js';

// Bumped when the text changes materially: everyone is asked to review and accept again.
export const TERMS_VERSION = '2026-11-10'; // shop pages, Discover, referrals, deal finder
export const PRIVACY_VERSION = '2026-11-10';
export const ROLES = ['owner', 'manager', 'helper', 'viewer'];
const MAX_OWNED_SHOPS = 5;
const INVITE_DAYS = 14;

const GLOBAL_SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL DEFAULT '',
  picture TEXT NOT NULL DEFAULT '',
  birth_ym TEXT,
  country TEXT,
  terms_version TEXT,
  privacy_version TEXT,
  consented_at TEXT,
  session_epoch INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  last_login TEXT
);
CREATE TABLE IF NOT EXISTS shops (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  created_by INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS memberships (
  shop_id INTEGER NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  guardian_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (shop_id, user_id)
);
CREATE TABLE IF NOT EXISTS invites (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  token TEXT NOT NULL UNIQUE,
  shop_id INTEGER NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  role TEXT NOT NULL,
  guardian_confirmed INTEGER NOT NULL DEFAULT 0,
  invited_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  expires_at TEXT NOT NULL,
  accepted_at TEXT,
  revoked INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS consents (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  version TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT '',
  at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL DEFAULT (datetime('now')),
  shop_id INTEGER,
  user_id INTEGER,
  action TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS catalog_cache (key TEXT PRIMARY KEY, json TEXT NOT NULL, fetched_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS idx_memberships_user ON memberships(user_id);
CREATE INDEX IF NOT EXISTS idx_invites_email ON invites(email);
CREATE INDEX IF NOT EXISTS idx_consents_user ON consents(user_id);
`;

export function openGlobal(dir, file = 'global.db') {
  fs.mkdirSync(dir, { recursive: true });
  const g = new Database(path.join(dir, file));
  g.pragma('journal_mode = DELETE');
  g.pragma('foreign_keys = ON');
  g.pragma('busy_timeout = 5000');
  g.exec(GLOBAL_SCHEMA);
  g.file = path.join(dir, file);
  return g;
}

// ---------------------------------------------------------------------------
// Age rules (US COPPA + EU GDPR art. 8):
//   under 13 → can't use the app;  13–17 → only in a shop, with a parent/guardian
//   confirmed by that shop's owner;  18+ → full account, can create shops.
// We store only birth year+month, the minimum needed to apply these rules.
// ---------------------------------------------------------------------------
export function ageOf(birthYm, now = new Date()) {
  const m = /^(\d{4})-(\d{2})$/.exec(String(birthYm || ''));
  if (!m) return null;
  const y = Number(m[1]); const mo = Number(m[2]);
  let age = now.getUTCFullYear() - y;
  if (now.getUTCMonth() + 1 < mo) age -= 1; // birthday month not reached yet
  return age;
}
export const isAdult = (u) => (ageOf(u?.birth_ym) ?? 0) >= 18;
export const isMinor = (u) => { const a = ageOf(u?.birth_ym); return a !== null && a >= 13 && a < 18; };

export function userState(u) {
  if (!u) return null;
  const age = ageOf(u.birth_ym);
  return {
    id: u.id, email: u.email, name: u.name, picture: u.picture, country: u.country, birth_ym: u.birth_ym,
    age, minor: age !== null && age < 18,
    needsProfile: !u.birth_ym || !u.country,
    needsConsent: u.terms_version !== TERMS_VERSION || u.privacy_version !== PRIVACY_VERSION,
    hasConsentedBefore: Boolean(u.terms_version),
  };
}

class PlatformError extends Error { constructor(m, s = 400, code) { super(m); this.status = s; this.code = code; } }

// ---------------------------------------------------------------------------
// One SQLite file + photo folder per shop, opened on demand.
// ---------------------------------------------------------------------------
export class ShopRegistry {
  constructor({ dir, build }) {
    this.dir = dir; this.build = build; this.open = new Map();
    // Finish any deletions that a restart interrupted.
    const shops = path.join(dir, 'shops');
    try { for (const f of fs.readdirSync(shops)) if (f.startsWith('.deleted-')) fs.rmSync(path.join(shops, f), { recursive: true, force: true }); } catch { /* none yet */ }
  }
  shopDir(id) { return path.join(this.dir, 'shops', String(Number(id))); }
  get(id) {
    const key = Number(id);
    let s = this.open.get(key);
    if (!s) {
      const d = this.shopDir(key);
      fs.mkdirSync(d, { recursive: true });
      const db = openDb(path.join(d, 'shop.db'));
      s = { id: key, db, photosDir: path.join(d, 'photos'), router: null };
      s.router = this.build(s);
      this.open.set(key, s);
    }
    return s;
  }
  remove(id, graceMs = 30000) {
    const key = Number(id);
    const s = this.open.get(key);
    this.open.delete(key);
    const dir = this.shopDir(key);
    const trash = path.join(this.dir, 'shops', `.deleted-${key}-${Date.now()}`);
    const purge = (target) => { try { s?.db.close(); } catch { /* ignore */ } fs.rmSync(target, { recursive: true, force: true }); };
    let moved = false;
    try { if (fs.existsSync(dir)) { fs.renameSync(dir, trash); moved = true; } } catch { moved = false; }
    if (moved && s && graceMs > 0) setTimeout(() => purge(trash), graceMs).unref();
    else purge(moved ? trash : dir);
  }
  closeAll() { for (const s of this.open.values()) { try { s.db.close(); } catch { /* ignore */ } } this.open.clear(); }
}

/** Disk space used by a shop's photos, in bytes. */
export function photosBytes(dir) {
  try { return fs.readdirSync(dir).reduce((a, f) => a + fs.statSync(path.join(dir, f)).size, 0); } catch { return 0; }
}

// ---------------------------------------------------------------------------
// One-time upgrade from the original single-family version (data/cards.db).
// The old file becomes shop #1; ALLOWED_EMAILS[0] becomes its owner and the
// other allowed emails become managers. A backup copy is kept first.
// ---------------------------------------------------------------------------
export function migrateLegacy(dir, allowedEmails = []) {
  const legacy = path.join(dir, 'cards.db');
  const finalFile = path.join(dir, 'global.db');
  const tmpName = 'global.db.migrating';
  const tmpFile = path.join(dir, tmpName);
  if (fs.existsSync(finalFile)) return null;

  const moveFiles = (shopId) => {
    const target = path.join(dir, 'shops', String(shopId));
    fs.mkdirSync(target, { recursive: true });
    if (fs.existsSync(legacy)) fs.renameSync(legacy, path.join(target, 'shop.db'));
    if (fs.existsSync(`${legacy}-journal`)) fs.renameSync(`${legacy}-journal`, path.join(target, 'shop.db-journal'));
    if (fs.existsSync(path.join(dir, 'photos'))) fs.renameSync(path.join(dir, 'photos'), path.join(target, 'photos'));
  };

  // A previous run stopped half-way: finish moving files, then publish the accounts db.
  if (fs.existsSync(tmpFile)) {
    const g = openGlobal(dir, tmpName);
    const shop = g.prepare('SELECT id FROM shops ORDER BY id LIMIT 1').get();
    const members = g.prepare('SELECT COUNT(*) AS n FROM memberships').get().n;
    g.close();
    if (!shop) { fs.rmSync(tmpFile, { force: true }); return migrateLegacy(dir, allowedEmails); }
    moveFiles(shop.id);
    fs.renameSync(tmpFile, finalFile);
    return { shopId: shop.id, members, resumed: true };
  }
  if (!fs.existsSync(legacy)) return null;

  fs.mkdirSync(path.join(dir, 'backups'), { recursive: true });
  fs.copyFileSync(legacy, path.join(dir, 'backups', `pre-accounts-${new Date().toISOString().slice(0, 10)}.db`));
  const old = openDb(legacy);
  const settings = getSettings(old);
  const oldUsers = old.prepare('SELECT email, name, picture, last_login FROM users ORDER BY last_login DESC').all();
  old.close();

  const g = openGlobal(dir, tmpName);
  const emails = [...new Set([...allowedEmails, ...(settings.extraEmails || [])].map((e) => String(e).toLowerCase()).filter(Boolean))];
  if (!emails.length && oldUsers[0]) emails.push(oldUsers[0].email.toLowerCase());
  let shopId;
  g.transaction(() => {
    shopId = Number(g.prepare('INSERT INTO shops (name) VALUES (?)').run(settings.businessName || 'My Card Shop').lastInsertRowid);
    emails.forEach((email, i) => {
      const prev = oldUsers.find((u) => u.email.toLowerCase() === email);
      g.prepare('INSERT OR IGNORE INTO users (email, name, picture, last_login) VALUES (?, ?, ?, ?)').run(email, prev?.name || '', prev?.picture || '', prev?.last_login || null);
      const uid = g.prepare('SELECT id FROM users WHERE email = ?').get(email).id;
      // Ages aren't known yet: everyone confirms age + terms at next sign-in. If the
      // owner turns out to be under 18, ownership moves to another member then.
      g.prepare('INSERT OR IGNORE INTO memberships (shop_id, user_id, role) VALUES (?, ?, ?)').run(shopId, uid, i === 0 ? 'owner' : 'manager');
      if (i === 0) g.prepare('UPDATE shops SET created_by = ? WHERE id = ?').run(uid, shopId);
    });
    g.prepare('INSERT INTO audit_log (shop_id, action, detail) VALUES (?, ?, ?)').run(shopId, 'migrated', `from single-shop version; members: ${emails.length}`);
  })();
  g.close();
  moveFiles(shopId);
  fs.renameSync(tmpFile, finalFile); // the upgrade only "counts" once everything is in place
  return { shopId, members: emails.length };
}

// ---------------------------------------------------------------------------
// Tiny in-memory rate limiter (per IP + bucket).
// ---------------------------------------------------------------------------
export function rateLimit({ windowMs, max, bucket }) {
  const hits = new Map();
  return (req, res, next) => {
    const key = `${bucket}:${req.ip}`;
    const now = Date.now();
    const list = (hits.get(key) || []).filter((t) => now - t < windowMs);
    if (list.length >= max) return res.status(429).json({ error: 'Too many tries. Please wait a minute and try again.' });
    list.push(now); hits.set(key, list);
    if (hits.size > 5000) { for (const [k, v] of hits) { if (!v.some((t) => now - t < windowMs)) hits.delete(k); } }
    next();
  };
}

// Paths a role may NOT use (inside a shop). Viewers can only read, and can't bulk-download.
const DOWNLOADS = [[/^\/backup$/, ['GET']], [/^\/export\//, ['GET']], [/^\/pnl\.csv$/, ['GET']]];
const HELPER_DENY = [
  [/^\/settings$/, ['PUT']], [/^\/storefront/, ['PUT', 'POST', 'DELETE']], [/^\/billing\//, ['POST', 'PUT', 'DELETE']], [/^\/backup$/, ['GET']], [/^\/export\//, ['GET']],
  [/^\/pnl\.csv$/, ['GET']], [/^\/recurring/, ['POST', 'PUT', 'DELETE']], [/^\/lots\/\d+$/, ['DELETE']],
];
const MANAGER_DENY = [[/^\/billing\//, ['POST', 'PUT', 'DELETE']]]; // only the owner buys credits
export function roleAllows(role, method, rawPath) {
  // Express matches routes case-insensitively and ignores a trailing slash, so do the same here.
  const p = String(rawPath || '/').toLowerCase().replace(/\/+$/, '') || '/';
  if (role === 'owner') return true;
  if (role === 'viewer') return (method === 'GET' || method === 'HEAD') && !DOWNLOADS.some(([re]) => re.test(p));
  const rules = role === 'manager' ? MANAGER_DENY : role === 'helper' ? HELPER_DENY : null;
  if (!rules) return false;
  return !rules.some(([re, methods]) => re.test(p) && methods.includes(method));
}

// ---------------------------------------------------------------------------
// HTTP routes for accounts, shops and teams.
// ---------------------------------------------------------------------------
export function createPlatform({ g, registry, auth, signupMode = 'open', allowedEmails = [], secureCookies = false, billing, platformAdmins = [] }) {
  const admins = new Set(platformAdmins.map((e) => String(e).toLowerCase()));
  // Admins must be adults with a finished profile (never a teen, even if their email is listed).
  const isPlatformAdmin = (u) => Boolean(u && admins.has(String(u.email).toLowerCase()) && isAdult(u));
  const r = express.Router();
  const SHOP_COOKIE = 'cbm_shop';
  const h = (fn) => async (req, res, next) => {
    try { await fn(req, res); } catch (e) {
      if (e instanceof PlatformError) return res.status(e.status).json({ error: e.message, code: e.code });
      next(e);
    }
  };
  const audit = (shopId, userId, action, detail = '') => g.prepare('INSERT INTO audit_log (shop_id, user_id, action, detail) VALUES (?, ?, ?, ?)').run(shopId, userId, action, detail);
  const getUser = (id) => g.prepare('SELECT * FROM users WHERE id = ?').get(id);
  const memberships = (uid) => g.prepare(`SELECT m.shop_id, m.role, m.status, s.name FROM memberships m JOIN shops s ON s.id = m.shop_id
    WHERE m.user_id = ? ORDER BY s.name`).all(uid);
  const membership = (shopId, uid) => g.prepare('SELECT * FROM memberships WHERE shop_id = ? AND user_id = ?').get(shopId, uid);
  const pendingInvites = (email) => g.prepare(`SELECT i.id, i.token, i.role, i.guardian_confirmed, i.expires_at, s.name AS shop_name, u.name AS inviter_name, u.email AS inviter_email
    FROM invites i JOIN shops s ON s.id = i.shop_id LEFT JOIN users u ON u.id = i.invited_by
    WHERE lower(i.email) = lower(?) AND i.accepted_at IS NULL AND i.revoked = 0 AND i.expires_at > datetime('now')`).all(email);

  function selectShop(res, shopId) {
    res.cookie(SHOP_COOKIE, String(shopId), { httpOnly: true, sameSite: 'lax', secure: secureCookies, maxAge: 400 * 864e5, path: '/' });
  }
  /** Picks the shop for this request: the cookie if still valid, else the first active membership. */
  function currentShop(req, uid) {
    const list = memberships(uid).filter((m) => m.status === 'active');
    const wanted = Number(req.cookies?.[SHOP_COOKIE]);
    return list.find((m) => m.shop_id === wanted) || list[0] || null;
  }

  // Must be signed in.
  const needUser = (req, res, next) => {
    const u = auth.currentUser(req);
    if (!u) return res.status(401).json({ error: 'Please sign in.', code: 'SIGNED_OUT' });
    req.user = u; req.state = userState(u);
    next();
  };
  // Signed in and finished sign-up (age, country, current terms).
  const needReady = (req, res, next) => needUser(req, res, () => {
    if (req.state.needsProfile) return res.status(403).json({ error: 'Please finish signing up first.', code: 'NEEDS_PROFILE' });
    if (req.state.age < 13) return res.status(403).json({ error: 'Sorry, you must be 13 or older to use Card Shop HQ.', code: 'UNDER_13' });
    if (req.state.needsConsent) return res.status(403).json({ error: 'Please review and accept the updated Terms and Privacy Policy.', code: 'NEEDS_CONSENT' });
    next();
  });

  // ---------- who am I ----------
  r.get('/me', (req, res) => {
    const u = auth.currentUser(req);
    if (!u) return res.json({ user: null });
    const st = userState(u);
    const ms = memberships(u.id);
    const cur = currentShop(req, u.id);
    res.json({
      user: { ...st, platformAdmin: isPlatformAdmin(u) }, memberships: ms, currentShopId: cur?.shop_id ?? null, role: cur?.role ?? null,
      invites: pendingInvites(u.email).map(({ token, ...rest }) => ({ ...rest, token })),
      versions: { terms: TERMS_VERSION, privacy: PRIVACY_VERSION },
    });
  });

  // ---------- sign-up steps ----------
  const profileSchema = z.object({
    name: z.string().trim().min(1, 'Tell us your name').max(80),
    birth_ym: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Pick your birth month and year'),
    country: z.string().trim().regex(/^[A-Z]{2}$/, 'Pick your country'),
  });
  r.post('/account/profile', needUser, h((req, res) => {
    const p = profileSchema.safeParse(req.body);
    if (!p.success) throw new PlatformError(p.error.issues[0].message);
    const age = ageOf(p.data.birth_ym);
    if (age === null || age > 120 || age < 0) throw new PlatformError('Please check your birth month and year.');
    const u = req.user;
    // Under-18s can't own a shop. That can only happen to shops upgraded from the
    // family version: hand ownership to another member (an adult if we know one).
    if (!u.birth_ym && age < 18) handOverOwnedShops(u.id);
    // Children under 13 can't use the app (COPPA). We don't keep anything about them:
    // the account (and any memberships) is deleted right away.
    if (!u.birth_ym && age < 13) {
      // Shops where the child is the only member can't be used by anyone: remove them too.
      const orphans = g.prepare(`SELECT m.shop_id FROM memberships m WHERE m.user_id = ?
        AND NOT EXISTS (SELECT 1 FROM memberships o WHERE o.shop_id = m.shop_id AND o.user_id != ?)`).all(u.id, u.id).map((r) => r.shop_id);
      g.transaction(() => {
        for (const sid of orphans) g.prepare('DELETE FROM shops WHERE id = ?').run(sid);
        g.prepare('DELETE FROM users WHERE id = ?').run(u.id);
        g.prepare('INSERT INTO audit_log (action, detail) VALUES (?, ?)').run('under13_deleted', '');
      })();
      for (const sid of orphans) registry.remove(sid);
      auth.clear(res);
      return res.json({ user: null, under13: true });
    }
    // Birth date is set once (so it can't be edited to get around the age rules).
    const birth = u.birth_ym || p.data.birth_ym;
    g.prepare('UPDATE users SET name = ?, birth_ym = ?, country = ? WHERE id = ?').run(p.data.name, birth, p.data.country, u.id);
    if (!u.birth_ym && isMinor({ birth_ym: birth })) {
      // A teen joining existing shops waits until that shop's owner confirms being their parent/guardian.
      g.prepare("UPDATE memberships SET status = 'pending_guardian' WHERE user_id = ? AND guardian_user_id IS NULL").run(u.id);
    }
    res.json({ user: userState(getUser(u.id)) });
  }));

  function handOverOwnedShops(uid) {
    for (const { shop_id: sid } of g.prepare("SELECT shop_id FROM memberships WHERE user_id = ? AND role = 'owner'").all(uid)) {
      const others = g.prepare('SELECT u.id, u.birth_ym FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.shop_id = ? AND m.user_id != ?').all(sid, uid);
      const next = others.find((o) => isAdult(o)) || others.find((o) => !o.birth_ym);
      if (!next) continue; // nobody else: the shop stays as it is until support helps
      g.transaction(() => {
        g.prepare("UPDATE memberships SET role = 'owner' WHERE shop_id = ? AND user_id = ?").run(sid, next.id);
        g.prepare("UPDATE memberships SET role = 'manager' WHERE shop_id = ? AND user_id = ?").run(sid, uid);
        audit(sid, null, 'ownership_moved_minor', `from user #${uid} to user #${next.id}`);
      })();
    }
  }

  r.post('/account/consent', needUser, h((req, res) => {
    if (req.body?.terms !== true || req.body?.privacy !== true) throw new PlatformError('Please tick both boxes to continue.');
    if (req.state.needsProfile) throw new PlatformError('Please tell us your age and country first.');
    g.transaction(() => {
      g.prepare("UPDATE users SET terms_version = ?, privacy_version = ?, consented_at = datetime('now') WHERE id = ?").run(TERMS_VERSION, PRIVACY_VERSION, req.user.id);
      g.prepare('INSERT INTO consents (user_id, kind, version) VALUES (?, ?, ?)').run(req.user.id, 'terms', TERMS_VERSION);
      g.prepare('INSERT INTO consents (user_id, kind, version) VALUES (?, ?, ?)').run(req.user.id, 'privacy', PRIVACY_VERSION);
    })();
    res.json({ user: userState(getUser(req.user.id)) });
  }));

  r.put('/account/name', needReady, h((req, res) => {
    const name = String(req.body?.name || '').trim();
    if (!name || name.length > 80) throw new PlatformError('Name must be 1–80 characters.');
    g.prepare('UPDATE users SET name = ? WHERE id = ?').run(name, req.user.id);
    res.json({ user: userState(getUser(req.user.id)) });
  }));

  // GDPR art. 15/20: everything we hold about you, as a file.
  r.get('/account/export', needUser, h((req, res) => {
    const u = getUser(req.user.id);
    const { session_epoch, ...profile } = u; // eslint-disable-line no-unused-vars
    const out = {
      exportedAt: new Date().toISOString(),
      note: 'Your personal data held by Card Shop HQ. Business data for each shop can be downloaded by its owner from Settings → Your data.',
      profile,
      memberships: memberships(u.id),
      consents: g.prepare('SELECT kind, version, at FROM consents WHERE user_id = ? ORDER BY id').all(u.id),
      invitesSent: g.prepare('SELECT email, role, created_at, accepted_at, revoked FROM invites WHERE invited_by = ?').all(u.id),
      activity: g.prepare('SELECT at, shop_id, action, detail FROM audit_log WHERE user_id = ? ORDER BY id DESC LIMIT 500').all(u.id),
    };
    res.setHeader('Content-Disposition', 'attachment; filename="my-card-shop-data.json"');
    res.json(out);
  }));

  // Sign out on every device.
  r.post('/account/logout-all', needUser, h((req, res) => {
    g.prepare('UPDATE users SET session_epoch = session_epoch + 1 WHERE id = ?').run(req.user.id);
    auth.clear(res);
    res.json({ ok: true });
  }));

  // GDPR art. 17: delete my account (and shops only I use).
  r.delete('/account', needUser, h((req, res) => {
    if (req.body?.confirm !== 'DELETE') throw new PlatformError('Type DELETE to confirm.');
    const uid = req.user.id;
    const owned = g.prepare("SELECT shop_id FROM memberships WHERE user_id = ? AND role = 'owner'").all(uid).map((m) => m.shop_id);
    const blocked = owned.filter((sid) => g.prepare('SELECT COUNT(*) AS n FROM memberships WHERE shop_id = ? AND user_id != ?').get(sid, uid).n > 0);
    if (blocked.length) {
      const names = blocked.map((sid) => g.prepare('SELECT name FROM shops WHERE id = ?').get(sid).name);
      throw new PlatformError(`You own ${names.join(', ')}, which other people use. Make someone else the owner (Team page) or delete the shop first.`, 409, 'OWNS_SHARED_SHOP');
    }
    g.transaction(() => {
      for (const sid of owned) { g.prepare('DELETE FROM shops WHERE id = ?').run(sid); }
      g.prepare('UPDATE invites SET revoked = 1 WHERE invited_by = ? AND accepted_at IS NULL').run(uid);
      g.prepare("UPDATE audit_log SET detail = '' WHERE user_id = ?").run(uid);
      // Only entries that start with exactly this email (e.g. "x@y.com as helper").
      const em = req.user.email;
      g.prepare(`UPDATE audit_log SET detail = '[deleted user]' || substr(detail, length(?) + 1)
        WHERE lower(substr(detail, 1, length(?))) = lower(?) AND (length(detail) = length(?) OR substr(detail, length(?) + 1, 1) = ' ')`).run(em, em, em, em, em);
      g.prepare('DELETE FROM invites WHERE lower(email) = lower(?)').run(req.user.email);
      g.prepare('DELETE FROM users WHERE id = ?').run(uid);
      g.prepare('INSERT INTO audit_log (action, detail) VALUES (?, ?)').run('account_deleted', `user #${uid}`);
    })();
    for (const sid of owned) registry.remove(sid);
    auth.clear(res);
    res.clearCookie(SHOP_COOKIE, { path: '/' });
    res.json({ ok: true, deletedShops: owned.length });
  }));

  // ---------- shops ----------
  r.post('/shops', needReady, h((req, res) => {
    if (!isAdult(req.user)) throw new PlatformError('Only adults (18+) can create a shop. Ask a parent or guardian to create one and invite you.', 403, 'ADULT_ONLY');
    const name = String(req.body?.name || '').trim();
    if (!name || name.length > 80) throw new PlatformError('Give your shop a name (up to 80 characters).');
    const owned = g.prepare("SELECT COUNT(*) AS n FROM memberships WHERE user_id = ? AND role = 'owner'").get(req.user.id).n;
    if (owned >= MAX_OWNED_SHOPS) throw new PlatformError(`You can own up to ${MAX_OWNED_SHOPS} shops.`);
    const id = g.transaction(() => {
      const sid = Number(g.prepare('INSERT INTO shops (name, created_by) VALUES (?, ?)').run(name, req.user.id).lastInsertRowid);
      g.prepare("INSERT INTO memberships (shop_id, user_id, role) VALUES (?, ?, 'owner')").run(sid, req.user.id);
      audit(sid, req.user.id, 'shop_created', name);
      return sid;
    })();
    billing?.welcome(id, req.user.id);
    // Came here from another shop's page? That shop earns bonus credits (once per person).
    if (req.body?.ref) {
      try { recordReferral({ g, billing, slug: String(req.body.ref).slice(0, 40), user: req.user, newShopId: id, credits: billing?.config.referralCredits, monthlyCap: billing?.config.referralMonthlyCap }); } catch (e) { console.error('referral failed', e); }
    }
    const shop = registry.get(id);
    shop.db.prepare("INSERT INTO settings (key, value) VALUES ('businessName', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(JSON.stringify(name));
    selectShop(res, id);
    res.status(201).json({ id, name });
  }));

  r.post('/shops/:id/select', needReady, h((req, res) => {
    const m = membership(Number(req.params.id), req.user.id);
    if (!m || m.status !== 'active') throw new PlatformError('You are not a member of that shop.', 404);
    selectShop(res, m.shop_id);
    res.json({ ok: true, shopId: m.shop_id, role: m.role });
  }));

  // Keep the shop name in the global list in sync when it's renamed in Settings.
  r.post('/shops/current/rename', needReady, h((req, res) => {
    const cur = currentShop(req, req.user.id);
    if (!cur || !['owner', 'manager'].includes(cur.role)) throw new PlatformError('Not allowed', 403);
    const name = String(req.body?.name || '').trim();
    if (!name || name.length > 80) throw new PlatformError('Shop name must be 1–80 characters.');
    g.prepare('UPDATE shops SET name = ? WHERE id = ?').run(name, cur.shop_id);
    res.json({ ok: true });
  }));

  r.delete('/shops/current', needReady, h((req, res) => {
    const cur = currentShop(req, req.user.id);
    if (!cur || cur.role !== 'owner') throw new PlatformError('Only the owner can delete a shop.', 403);
    if (String(req.body?.confirm || '').trim() !== cur.name) throw new PlatformError(`Type the shop name "${cur.name}" to confirm.`);
    g.prepare('DELETE FROM shops WHERE id = ?').run(cur.shop_id);
    audit(null, req.user.id, 'shop_deleted', `#${cur.shop_id}`);
    registry.remove(cur.shop_id);
    res.clearCookie(SHOP_COOKIE, { path: '/' });
    res.json({ ok: true });
  }));

  // ---------- team ----------
  function teamCtx(req) {
    const cur = currentShop(req, req.user.id);
    if (!cur) throw new PlatformError('Pick a shop first.', 409, 'NO_SHOP');
    return cur;
  }
  r.get('/team', needReady, h((req, res) => {
    const cur = teamCtx(req);
    const members = g.prepare(`SELECT u.id, u.email, u.name, u.picture, u.birth_ym, m.role, m.status, m.guardian_user_id, m.created_at
      FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.shop_id = ? ORDER BY CASE m.role WHEN 'owner' THEN 0 WHEN 'manager' THEN 1 WHEN 'helper' THEN 2 ELSE 3 END, u.name`)
      .all(cur.shop_id).map(({ birth_ym, ...m }) => ({ ...m, minor: (ageOf(birth_ym) ?? 99) < 18, ageKnown: Boolean(birth_ym) }));
    const canManage = ['owner', 'manager'].includes(cur.role);
    const invites = canManage ? g.prepare(`SELECT id, token, email, role, guardian_confirmed, created_at, expires_at FROM invites
      WHERE shop_id = ? AND accepted_at IS NULL AND revoked = 0 AND expires_at > datetime('now') ORDER BY id DESC`).all(cur.shop_id) : [];
    res.json({ shopId: cur.shop_id, shopName: cur.name, myRole: cur.role, myId: req.user.id, members, invites });
  }));

  const inviteSchema = z.object({
    email: z.string().trim().toLowerCase().email('That email doesn\'t look right'),
    role: z.enum(['manager', 'helper', 'viewer']),
    guardian_confirmed: z.boolean().default(false),
  });
  r.post('/team/invites', needReady, rateLimit({ windowMs: 3600e3, max: 30, bucket: 'invite' }), h((req, res) => {
    const cur = teamCtx(req);
    if (!['owner', 'manager'].includes(cur.role)) throw new PlatformError('Only owners and managers can invite people.', 403);
    const p = inviteSchema.safeParse(req.body);
    if (!p.success) throw new PlatformError(p.error.issues[0].message);
    const d = p.data;
    if (cur.role === 'manager' && d.role === 'manager') throw new PlatformError('Managers can invite helpers and viewers. Ask the owner to add managers.', 403);
    if (d.guardian_confirmed && cur.role !== 'owner') throw new PlatformError('Only the shop owner can confirm being a parent/guardian.', 403);
    if (d.guardian_confirmed && !isAdult(req.user)) throw new PlatformError('Only adults can act as a parent/guardian.', 403);
    const existing = g.prepare('SELECT 1 FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.shop_id = ? AND lower(u.email) = ?').get(cur.shop_id, d.email);
    if (existing) throw new PlatformError('That person is already on the team.');
    g.prepare("UPDATE invites SET revoked = 1 WHERE shop_id = ? AND lower(email) = ? AND accepted_at IS NULL").run(cur.shop_id, d.email);
    const token = crypto.randomBytes(24).toString('base64url');
    const expires = new Date(Date.now() + INVITE_DAYS * 864e5).toISOString().replace('T', ' ').slice(0, 19);
    g.prepare('INSERT INTO invites (token, shop_id, email, role, guardian_confirmed, invited_by, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(token, cur.shop_id, d.email, d.role, d.guardian_confirmed ? 1 : 0, req.user.id, expires);
    audit(cur.shop_id, req.user.id, 'invite_created', `${d.email} as ${d.role}${d.guardian_confirmed ? ' (guardian confirmed)' : ''}`);
    res.status(201).json({ token, email: d.email, role: d.role, expires_at: expires });
  }));
  r.delete('/team/invites/:id', needReady, h((req, res) => {
    const cur = teamCtx(req);
    if (!['owner', 'manager'].includes(cur.role)) throw new PlatformError('Not allowed', 403);
    const info = g.prepare('UPDATE invites SET revoked = 1 WHERE id = ? AND shop_id = ?').run(Number(req.params.id), cur.shop_id);
    if (!info.changes) throw new PlatformError('Invite not found', 404);
    res.json({ ok: true });
  }));

  r.put('/team/members/:uid', needReady, h((req, res) => {
    const cur = teamCtx(req);
    const uid = Number(req.params.uid);
    const role = String(req.body?.role || '');
    if (!['manager', 'helper', 'viewer'].includes(role)) throw new PlatformError('Pick manager, helper or viewer.');
    if (uid === req.user.id) throw new PlatformError("You can't change your own role.");
    const target = membership(cur.shop_id, uid);
    if (!target) throw new PlatformError('Member not found', 404);
    if (target.role === 'owner') throw new PlatformError("The owner's role can't be changed. Use \"Make owner\" to hand over the shop.", 403);
    if (cur.role === 'manager' && (target.role === 'manager' || role === 'manager')) throw new PlatformError('Only the owner can add or change managers.', 403);
    if (!['owner', 'manager'].includes(cur.role)) throw new PlatformError('Not allowed', 403);
    g.prepare('UPDATE memberships SET role = ? WHERE shop_id = ? AND user_id = ?').run(role, cur.shop_id, uid);
    audit(cur.shop_id, req.user.id, 'role_changed', `user #${uid} → ${role}`);
    res.json({ ok: true });
  }));

  r.delete('/team/members/:uid', needReady, h((req, res) => {
    const cur = teamCtx(req);
    const uid = Number(req.params.uid);
    const target = membership(cur.shop_id, uid);
    if (!target) throw new PlatformError('Member not found', 404);
    const self = uid === req.user.id;
    if (target.role === 'owner') throw new PlatformError(self ? 'Owners can\'t leave. Make someone else the owner first, or delete the shop.' : 'The owner can\'t be removed.', 403);
    if (!self) {
      if (!['owner', 'manager'].includes(cur.role)) throw new PlatformError('Not allowed', 403);
      if (cur.role === 'manager' && target.role === 'manager') throw new PlatformError('Only the owner can remove managers.', 403);
    }
    g.prepare('DELETE FROM memberships WHERE shop_id = ? AND user_id = ?').run(cur.shop_id, uid);
    audit(cur.shop_id, req.user.id, self ? 'left_shop' : 'member_removed', `user #${uid}`);
    if (self) res.clearCookie(SHOP_COOKIE, { path: '/' });
    res.json({ ok: true });
  }));

  // Owner confirms they are the parent/guardian of a teen member → access starts.
  r.post('/team/members/:uid/guardian', needReady, h((req, res) => {
    const cur = teamCtx(req);
    if (cur.role !== 'owner' || !isAdult(req.user)) throw new PlatformError('Only an adult shop owner can confirm this.', 403);
    if (req.body?.confirm !== true) throw new PlatformError('Please confirm you are their parent or legal guardian.');
    const uid = Number(req.params.uid);
    const target = membership(cur.shop_id, uid);
    if (!target) throw new PlatformError('Member not found', 404);
    g.prepare("UPDATE memberships SET status = 'active', guardian_user_id = ? WHERE shop_id = ? AND user_id = ?").run(req.user.id, cur.shop_id, uid);
    g.prepare('INSERT INTO consents (user_id, kind, version, detail) VALUES (?, ?, ?, ?)').run(uid, 'guardian', TERMS_VERSION, `confirmed by user #${req.user.id} for shop #${cur.shop_id}`);
    audit(cur.shop_id, req.user.id, 'guardian_confirmed', `user #${uid}`);
    res.json({ ok: true });
  }));

  r.post('/team/transfer', needReady, h((req, res) => {
    const cur = teamCtx(req);
    if (cur.role !== 'owner') throw new PlatformError('Only the owner can hand over the shop.', 403);
    const uid = Number(req.body?.user_id);
    const target = membership(cur.shop_id, uid);
    if (!target || uid === req.user.id) throw new PlatformError('Pick another team member.');
    const tu = getUser(uid);
    if (!isAdult(tu) || target.status !== 'active') throw new PlatformError('The new owner must be an active adult (18+) member.', 403);
    g.transaction(() => {
      g.prepare("UPDATE memberships SET role = 'owner' WHERE shop_id = ? AND user_id = ?").run(cur.shop_id, uid);
      g.prepare("UPDATE memberships SET role = 'manager' WHERE shop_id = ? AND user_id = ?").run(cur.shop_id, req.user.id);
      audit(cur.shop_id, req.user.id, 'ownership_transferred', `to user #${uid}`);
    })();
    res.json({ ok: true });
  }));

  // ---------- invitations (invitee side) ----------
  function findInvite(token, email) {
    const inv = g.prepare(`SELECT i.*, s.name AS shop_name, u.name AS inviter_name FROM invites i JOIN shops s ON s.id = i.shop_id
      LEFT JOIN users u ON u.id = i.invited_by WHERE i.token = ?`).get(String(token));
    if (!inv || inv.revoked) throw new PlatformError('This invite link is not valid any more. Ask for a new one.', 404);
    if (inv.accepted_at) throw new PlatformError('This invite was already used.', 410);
    if (inv.expires_at <= new Date().toISOString().replace('T', ' ').slice(0, 19)) throw new PlatformError('This invite has expired. Ask for a new one.', 410);
    if (inv.email.toLowerCase() !== String(email).toLowerCase()) {
      throw new PlatformError(`This invite is for ${inv.email}. Sign in with that Google account to accept it.`, 403, 'WRONG_ACCOUNT');
    }
    return inv;
  }
  r.get('/invites/:token', needUser, h((req, res) => {
    const inv = findInvite(req.params.token, req.user.email);
    res.json({ shop_name: inv.shop_name, role: inv.role, inviter_name: inv.inviter_name, email: inv.email, guardian_confirmed: Boolean(inv.guardian_confirmed) });
  }));
  r.post('/invites/:token/accept', needReady, h((req, res) => {
    const inv = findInvite(req.params.token, req.user.email);
    const minor = isMinor(req.user);
    const status = minor && !inv.guardian_confirmed ? 'pending_guardian' : 'active';
    g.transaction(() => {
      g.prepare('INSERT INTO memberships (shop_id, user_id, role, status, guardian_user_id) VALUES (?, ?, ?, ?, ?) ON CONFLICT(shop_id, user_id) DO NOTHING')
        .run(inv.shop_id, req.user.id, inv.role, status, minor && inv.guardian_confirmed ? inv.invited_by : null);
      g.prepare("UPDATE invites SET accepted_at = datetime('now') WHERE id = ?").run(inv.id);
      if (minor && inv.guardian_confirmed) g.prepare('INSERT INTO consents (user_id, kind, version, detail) VALUES (?, ?, ?, ?)').run(req.user.id, 'guardian', TERMS_VERSION, `confirmed by user #${inv.invited_by} for shop #${inv.shop_id}`);
      audit(inv.shop_id, req.user.id, 'invite_accepted', `${inv.role}${status === 'pending_guardian' ? ' (waiting for guardian)' : ''}`);
    })();
    if (status === 'active') selectShop(res, inv.shop_id);
    res.json({ ok: true, shopId: inv.shop_id, status });
  }));
  r.post('/invites/:token/decline', needUser, h((req, res) => {
    const inv = findInvite(req.params.token, req.user.email);
    g.prepare('UPDATE invites SET revoked = 1 WHERE id = ?').run(inv.id);
    res.json({ ok: true });
  }));

  // ---------- Card Shop HQ admin: credits for every shop ----------
  const needAdmin = (req, res, next) => needReady(req, res, () => {
    if (!isPlatformAdmin(req.user)) return res.status(404).json({ error: 'Not found' });
    next();
  });
  const billingCall = (fn) => h((req, res) => {
    try { fn(req, res); } catch (e) {
      if (e instanceof BillingError) throw new PlatformError(e.message, e.status, e.code);
      throw e;
    }
  });
  r.get('/admin/billing', needAdmin, (req, res) => res.json(billing.adminView()));
  r.post('/admin/shops/:id/credits', needAdmin, billingCall((req, res) => {
    const p = z.object({ credits: z.number().int().refine((n) => n !== 0 && Math.abs(n) <= 1_000_000, 'Enter a whole number of credits (not 0)'), note: z.string().trim().max(200).optional() }).safeParse(req.body);
    if (!p.success) throw new PlatformError(p.error.issues[0].message);
    const shopId = Number(req.params.id);
    if (!g.prepare('SELECT 1 FROM shops WHERE id = ?').get(shopId)) throw new PlatformError('Shop not found.', 404);
    billing.grant({ shopId, credits: p.data.credits, adminId: req.user.id, note: p.data.note });
    audit(shopId, req.user.id, 'credits_adjusted', `${p.data.credits > 0 ? '+' : ''}${p.data.credits}${p.data.note ? ` (${p.data.note})` : ''}`);
    res.json(billing.adminView());
  }));
  r.post('/admin/requests/:id/approve', needAdmin, billingCall((req, res) => {
    const done = billing.approve({ id: Number(req.params.id), adminId: req.user.id, note: String(req.body?.note || '') });
    // The shop paid real money for these credits: that's an AI expense in its P&L.
    try {
      registry.get(done.shop_id).db.prepare(`INSERT INTO ai_usage (date, feature, model, cost_micro, ok, note, via, credits) VALUES (?, 'credits', 'Card Shop HQ', ?, 1, ?, 'purchase', ?)`)
        .run(new Date().toISOString().slice(0, 10), done.price_cents * 10000, `Bought ${done.credits} AI credits`, done.credits);
    } catch (e) { console.error('could not record the credit purchase in the shop', done.shop_id, e); }
    audit(done.shop_id, req.user.id, 'credits_purchased', `${done.credits} credits for ${done.price_cents}¢ (request #${done.id})`);
    res.json(billing.adminView());
  }));
  r.post('/admin/requests/:id/decline', needAdmin, billingCall((req, res) => {
    billing.decline({ id: Number(req.params.id), adminId: req.user.id, note: String(req.body?.note || '') });
    res.json(billing.adminView());
  }));

  // ---------- everything else is shop data: resolve the shop + check the role ----------
  const shopGate = (req, res, next) => needReady(req, res, () => {
    const cur = currentShop(req, req.user.id);
    if (!cur) {
      const waiting = memberships(req.user.id).some((m) => m.status === 'pending_guardian');
      return res.status(409).json({ error: waiting ? 'Waiting for a parent or guardian to confirm your access.' : 'Create or join a shop first.', code: waiting ? 'WAITING_GUARDIAN' : 'NO_SHOP' });
    }
    if (!roleAllows(cur.role, req.method, req.path)) {
      return res.status(403).json({ error: cur.role === 'viewer' ? 'You have view-only access to this shop.' : 'Your role in this shop can\'t do that. Ask the owner.', code: 'ROLE' });
    }
    req.shop = registry.get(cur.shop_id);
    req.role = cur.role;
    req.shop.router(req, res, next);
  });

  return { router: r, shopGate, signupAllowed: (email) => signupMode === 'open' || allowedEmails.includes(email) || pendingInvites(email).length > 0 };
}
