import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { OAuth2Client } from 'google-auth-library';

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
    if (!p.exp || p.exp < Date.now() || !Number.isInteger(p.uid)) return null;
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

/**
 * Google sign-in for everyone. A first sign-in creates the account; the app then
 * asks for age, country and agreement to the Terms before anything else works.
 */
export function createAuth({ g, secret, googleClientId, devLogin, secureCookies, signupAllowed = () => true }) {
  const google = googleClientId ? new OAuth2Client(googleClientId) : null;

  function setSession(res, user) {
    const token = sign({ uid: user.id, ep: user.session_epoch, exp: Date.now() + SESSION_DAYS * 864e5 }, secret);
    res.cookie(COOKIE, token, { httpOnly: true, sameSite: 'lax', secure: secureCookies, maxAge: SESSION_DAYS * 864e5, path: '/' });
  }
  function clear(res) { res.clearCookie(COOKIE, { path: '/' }); }

  /** Finds or creates the account for a verified email. Returns null if sign-ups are closed for it. */
  function upsert({ email, name, picture }) {
    const e = email.toLowerCase();
    const existing = g.prepare('SELECT * FROM users WHERE email = ?').get(e);
    if (!existing && !signupAllowed(e)) return null;
    if (existing) {
      g.prepare("UPDATE users SET name = CASE WHEN name = '' THEN ? ELSE name END, picture = ?, last_login = datetime('now') WHERE id = ?").run(name || '', picture || '', existing.id);
    } else {
      g.prepare("INSERT INTO users (email, name, picture, last_login) VALUES (?, ?, ?, datetime('now'))").run(e, name || '', picture || '');
    }
    return g.prepare('SELECT * FROM users WHERE email = ?').get(e);
  }

  function currentUser(req) {
    const p = verify(req.cookies?.[COOKIE], secret);
    if (!p) return null;
    const u = g.prepare('SELECT * FROM users WHERE id = ?').get(p.uid);
    if (!u || u.session_epoch !== p.ep) return null; // deleted account or "sign out everywhere"
    return u;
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
    if (!payload?.email || !payload.email_verified) return res.status(401).json({ error: 'Your Google email is not verified.' });
    const user = upsert({ email: payload.email, name: payload.name, picture: payload.picture });
    if (!user) return res.status(403).json({ error: 'Sign-ups are invite-only right now. Ask a shop owner to invite you.' });
    setSession(res, user);
    res.json({ ok: true });
  }

  // Local testing only: sign in as any email without Google.
  function devLoginHandler(req, res) {
    if (!devLogin) return res.status(404).json({ error: 'Not found' });
    const email = typeof req.body?.email === 'string' && /^[^\s@]+@[^\s@]+$/.test(req.body.email) ? req.body.email : 'dev@example.com';
    const user = upsert({ email, name: req.body?.name || 'Dev Tester', picture: '' });
    if (!user) return res.status(403).json({ error: 'Sign-ups are invite-only right now.' });
    setSession(res, user);
    res.json({ ok: true });
  }

  function logout(req, res) { clear(res); res.json({ ok: true }); }

  return { currentUser, googleLogin, devLoginHandler, logout, clear };
}
