import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { OAuth2Client } from 'google-auth-library';
import { getSettings } from './db.js';

const COOKIE = 'cbm_session';
const SESSION_DAYS = 30;

export function loadSecret(dir) {
  if (process.env.SESSION_SECRET) return process.env.SESSION_SECRET;
  const file = path.join(dir, '.session-secret');
  try {
    return fs.readFileSync(file, 'utf8').trim();
  } catch {
    const s = crypto.randomBytes(48).toString('base64url');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(file, s, { mode: 0o600 });
    return s;
  }
}

function sign(payload, secret) {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const mac = crypto.createHmac('sha256', secret).update(body).digest('base64url');
  return `${body}.${mac}`;
}

function verify(token, secret) {
  if (typeof token !== 'string' || !token.includes('.')) return null;
  const [body, mac] = token.split('.');
  const expected = crypto.createHmac('sha256', secret).update(body).digest('base64url');
  const a = Buffer.from(mac);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const p = JSON.parse(Buffer.from(body, 'base64url').toString());
    if (!p.exp || p.exp < Date.now()) return null;
    return p;
  } catch {
    return null;
  }
}

export function envEmails() {
  return (process.env.ALLOWED_EMAILS || '')
    .split(/[,;\s]+/)
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
}

export function isAllowed(db, email) {
  const e = String(email || '').toLowerCase();
  if (!e) return false;
  if (envEmails().includes(e)) return true;
  const extra = getSettings(db).extraEmails || [];
  return extra.map((x) => String(x).toLowerCase()).includes(e);
}

export function createAuth({ db, secret, googleClientId, devLogin, secureCookies }) {
  const google = googleClientId ? new OAuth2Client(googleClientId) : null;

  function setSession(res, user) {
    const token = sign({ email: user.email, exp: Date.now() + SESSION_DAYS * 864e5 }, secret);
    res.cookie(COOKIE, token, {
      httpOnly: true,
      sameSite: 'lax',
      secure: secureCookies,
      maxAge: SESSION_DAYS * 864e5,
      path: '/',
    });
  }

  function recordLogin(user) {
    db.prepare(`INSERT INTO users (email, name, picture, last_login) VALUES (?, ?, ?, datetime('now'))
      ON CONFLICT(email) DO UPDATE SET name = excluded.name, picture = excluded.picture, last_login = excluded.last_login`)
      .run(user.email, user.name || '', user.picture || '');
  }

  function currentUser(req) {
    const p = verify(req.cookies?.[COOKIE], secret);
    if (!p) return null;
    // Re-check the allow list on every request so removing someone takes effect immediately.
    const devOk = devLogin && p.email === 'dev@example.com';
    if (!devOk && !isAllowed(db, p.email)) return null;
    const u = db.prepare('SELECT email, name, picture FROM users WHERE email = ?').get(p.email);
    return u || { email: p.email, name: '', picture: '' };
  }

  function requireUser(req, res, next) {
    const u = currentUser(req);
    if (!u) return res.status(401).json({ error: 'Please sign in.' });
    req.user = u;
    next();
  }

  async function googleLogin(req, res) {
    if (!google) return res.status(400).json({ error: 'Google sign-in is not configured on the server.' });
    const credential = req.body?.credential;
    if (typeof credential !== 'string') return res.status(400).json({ error: 'Missing Google credential.' });
    let payload;
    try {
      const ticket = await google.verifyIdToken({ idToken: credential, audience: googleClientId });
      payload = ticket.getPayload();
    } catch {
      return res.status(401).json({ error: 'Google sign-in failed. Please try again.' });
    }
    if (!payload?.email || !payload.email_verified) {
      return res.status(401).json({ error: 'Your Google email is not verified.' });
    }
    const email = payload.email.toLowerCase();
    if (!isAllowed(db, email)) {
      return res.status(403).json({ error: `${email} isn't on the guest list for this app. Ask the owner to add you in Settings.` });
    }
    const user = { email, name: payload.name || '', picture: payload.picture || '' };
    recordLogin(user);
    setSession(res, user);
    res.json({ user });
  }

  function devLoginHandler(req, res) {
    if (!devLogin) return res.status(404).json({ error: 'Not found' });
    const user = { email: 'dev@example.com', name: 'Dev Tester', picture: '' };
    recordLogin(user);
    setSession(res, user);
    res.json({ user });
  }

  function logout(req, res) {
    res.clearCookie(COOKIE, { path: '/' });
    res.json({ ok: true });
  }

  return { requireUser, currentUser, googleLogin, devLoginHandler, logout };
}
