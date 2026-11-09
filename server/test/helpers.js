import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../index.js';

/** Starts the app on a random port with its own empty data folder. */
export async function startApp(opts = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cardshop-'));
  const app = createApp({ dir, devLogin: true, secret: 'test-secret', authRateMax: 10000, ...opts });
  const server = await new Promise((resolve) => { const s = app.listen(0, () => resolve(s)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  return {
    app, dir, base,
    stop: () => { server.close(); app.locals.registry.closeAll(); app.locals.g.close(); fs.rmSync(dir, { recursive: true, force: true }); },
  };
}

/** A browser-like client with its own cookie jar. */
export function client(base) {
  const jar = new Map();
  const cookie = () => [...jar.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
  async function call(method, url, body, { csrf = true, raw = false } = {}) {
    const headers = { 'content-type': 'application/json' };
    if (csrf) headers['x-requested-with'] = 'cardshop';
    if (jar.size) headers.cookie = cookie();
    const res = await fetch(base + url, { method, headers, body: body ? JSON.stringify(body) : undefined });
    for (const c of res.headers.getSetCookie()) {
      const [pair] = c.split(';');
      const i = pair.indexOf('=');
      const k = pair.slice(0, i); const v = pair.slice(i + 1);
      if (!v || /Expires=Thu, 01 Jan 1970/i.test(c)) jar.delete(k); else jar.set(k, v);
    }
    if (raw) return res;
    const text = await res.text();
    let json; try { json = JSON.parse(text); } catch { json = text; }
    return { status: res.status, body: json };
  }
  return { call, jar, cookie };
}

/** Signs up a user through the real flow: dev sign-in → profile → consent → (optional) shop. */
export async function signUp(base, email, { birth = '1985-06', country = 'US', name = 'Tester', shop = 'Test Shop' } = {}) {
  const c = client(base);
  let r = await c.call('POST', '/api/auth/dev', { email, name });
  if (r.status !== 200) throw new Error(`sign in failed: ${JSON.stringify(r.body)}`);
  r = await c.call('POST', '/api/account/profile', { name, birth_ym: birth, country });
  if (r.status !== 200) throw new Error(`profile failed: ${JSON.stringify(r.body)}`);
  r = await c.call('POST', '/api/account/consent', { terms: true, privacy: true });
  if (r.status !== 200) throw new Error(`consent failed: ${JSON.stringify(r.body)}`);
  if (shop) {
    r = await c.call('POST', '/api/shops', { name: shop });
    if (r.status !== 201) throw new Error(`shop failed: ${JSON.stringify(r.body)}`);
    c.shopId = r.body.id;
  }
  return c;
}
