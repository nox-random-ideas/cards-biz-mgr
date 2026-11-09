// "Bring your own AI": a person connects their own Claude / OpenAI / Gemini / OpenRouter key.
// The key never leaves this browser: it's stored encrypted on this device (per person),
// and card photos go straight from here to that company. Our server only receives the
// card names the AI read back, which it needs to save the cards anyway.
import { useSyncExternalStore } from 'react';
import { api } from './api';
import type { AiCard } from './types';

export type ProviderId = 'anthropic' | 'openai' | 'gemini' | 'openrouter';
export type OwnAi = { provider: ProviderId; key: string; model: string; on: boolean };
export type OwnResult = { provider: ProviderId; model: string; cards?: AiCard[]; error?: string };

export const PROVIDERS: Record<ProviderId, { name: string; company: string; defaultModel: string; keyUrl: string; keyHint: string; note: string }> = {
  anthropic: { name: 'Claude', company: 'Anthropic', defaultModel: 'claude-opus-5-5', keyUrl: 'https://console.anthropic.com/settings/keys', keyHint: 'sk-ant-…', note: 'An Anthropic API key (paid per use, separate from a Claude.ai plan).' },
  openai: { name: 'OpenAI', company: 'OpenAI', defaultModel: 'gpt-5-mini', keyUrl: 'https://platform.openai.com/api-keys', keyHint: 'sk-…', note: 'An OpenAI API key (paid per use, separate from a ChatGPT plan).' },
  gemini: { name: 'Gemini', company: 'Google', defaultModel: 'gemini-2.5-flash', keyUrl: 'https://aistudio.google.com/app/apikey', keyHint: 'AIza…', note: 'A Google AI Studio key (has a free tier).' },
  openrouter: { name: 'OpenRouter', company: 'OpenRouter', defaultModel: 'google/gemini-2.5-flash', keyUrl: 'https://openrouter.ai/settings/keys', keyHint: 'sk-or-…', note: 'One sign-in, many AI models, paid from your OpenRouter balance.' },
};

// ---------------- encrypted storage on this device ----------------
const DB_NAME = 'cardshop-own-ai';
const STORE = 'keys';
const memory = new Map<string, OwnAi>(); // used only if this browser blocks storage (e.g. some private windows)
let storageWorks = true;

function openIdb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') { reject(new Error('no indexedDB')); return; }
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
function idbDo<T>(db: IDBDatabase, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest): Promise<T> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, mode);
    const req = fn(tx.objectStore(STORE));
    tx.oncomplete = () => resolve(req.result as T);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}
/** A device key that can encrypt and decrypt but can never be read out of the browser. */
async function deviceKey(db: IDBDatabase): Promise<CryptoKey> {
  const have = await idbDo<CryptoKey | undefined>(db, 'readonly', (s) => s.get('device-key'));
  if (have) return have;
  const k = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  await idbDo(db, 'readwrite', (s) => s.put(k, 'device-key'));
  return k;
}
const slot = (userId: number) => `user-${userId}`;

async function readStored(userId: number): Promise<OwnAi | null> {
  try {
    const db = await openIdb();
    try {
      const rec = await idbDo<{ iv: Uint8Array<ArrayBuffer>; data: ArrayBuffer } | undefined>(db, 'readonly', (s) => s.get(slot(userId)));
      if (!rec) return null;
      const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: rec.iv }, await deviceKey(db), rec.data);
      const v = JSON.parse(new TextDecoder().decode(plain));
      return v && PROVIDERS[v.provider as ProviderId] && typeof v.key === 'string' ? { provider: v.provider, key: v.key, model: String(v.model || ''), on: v.on !== false } : null;
    } finally { db.close(); }
  } catch {
    storageWorks = false;
    return memory.get(slot(userId)) ?? null;
  }
}
async function writeStored(userId: number, v: OwnAi | null) {
  memory.delete(slot(userId));
  try {
    const db = await openIdb();
    try {
      if (!v) { await idbDo(db, 'readwrite', (s) => s.delete(slot(userId))); return; }
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await deviceKey(db), new TextEncoder().encode(JSON.stringify(v)));
      await idbDo(db, 'readwrite', (s) => s.put({ iv, data }, slot(userId)));
      storageWorks = true;
    } finally { db.close(); }
  } catch {
    storageWorks = false;
    if (v) memory.set(slot(userId), v);
  }
}

// ---------------- a tiny store so every screen sees the same connection ----------------
type State = { userId: number | null; ai: OwnAi | null; ready: boolean; remembered: boolean };
let state: State = { userId: null, ai: null, ready: false, remembered: true };
const listeners = new Set<() => void>();
const set = (s: State) => { state = s; listeners.forEach((l) => l()); };

/** Loads this person's connection (call when we know who is signed in). */
export async function loadOwnAi(userId: number) {
  if (state.userId === userId && state.ready) return;
  set({ userId, ai: null, ready: false, remembered: true });
  const ai = await readStored(userId);
  if (state.userId === userId) set({ userId, ai, ready: true, remembered: storageWorks });
}
export async function saveOwnAi(ai: OwnAi | null) {
  const userId = state.userId;
  if (userId == null) throw new Error('Please sign in again.');
  await writeStored(userId, ai);
  if (state.userId === userId) set({ ...state, ai, ready: true, remembered: storageWorks });
}
/** Removes a person's saved key from this device (used on disconnect and when deleting an account). */
export async function forgetOwnAi(userId: number) {
  await writeStored(userId, null);
  if (state.userId === userId) set({ ...state, ai: null });
}
export function useOwnAi() {
  return useSyncExternalStore((l) => { listeners.add(l); return () => { listeners.delete(l); }; }, () => state);
}
/** The connection to use for a scan right now, if the person turned it on. */
export const activeOwnAi = () => (state.ready && state.ai?.on ? state.ai : null);
export const keyTail = (key: string) => `…${key.slice(-4)}`;

// ---------------- talking to the AI companies (from this browser only) ----------------
type Reader = { prompt: string; schema: Record<string, unknown> };
let reader: Promise<Reader> | null = null;
const getReader = () => (reader ??= api.get<Reader>('/api/ai/reader').catch((e) => { reader = null; throw e; }));

async function call(ai: OwnAi, url: string, init: RequestInit): Promise<any> {
  const p = PROVIDERS[ai.provider];
  let res: Response;
  try { res = await fetch(url, init); } catch { throw new Error(`Couldn't reach ${p.company}. Check your internet and try again.`); }
  if (res.ok) return res.json();
  let msg = '';
  try { const j = await res.json(); msg = String(j?.error?.message || j?.message || ''); } catch { /* not JSON */ }
  if (res.status === 401 || res.status === 403) throw new Error(`${p.company} didn't accept your key. Reconnect it in Settings → AI.`);
  if (res.status === 402) throw new Error(`Your ${p.company} account is out of credit. Add some on their website, then try again.`);
  if (res.status === 429) throw new Error(`${p.company} says slow down (or your account is out of credit). Wait a minute and try again.`);
  if (res.status === 404) throw new Error(`${p.company} doesn't know the model "${ai.model}". Change it in Settings → AI.`);
  if (res.status === 400) throw new Error(`${p.company} couldn't read that request${msg ? `: ${msg.slice(0, 160)}` : ''}.`);
  throw new Error(`${p.company} had a problem (${res.status}). Try again in a moment.`);
}

const anthropicHeaders = (key: string) => ({
  'x-api-key': key,
  'anthropic-version': '2023-06-01',
  // Required by Anthropic for calls straight from a browser (the key is the person's own).
  'anthropic-dangerous-direct-browser-access': 'true',
});

/** Gemini wants an OpenAPI-style schema: upper-case types and no additionalProperties. */
function geminiSchema(s: any): any {
  if (Array.isArray(s)) return s.map(geminiSchema);
  if (!s || typeof s !== 'object') return s;
  const out: any = {};
  for (const [k, v] of Object.entries(s)) {
    if (k === 'additionalProperties') continue;
    out[k] = k === 'type' && typeof v === 'string' ? v.toUpperCase() : geminiSchema(v);
  }
  return out;
}

/** Pulls the card list out of an AI's text answer (tolerates ```json fences and extra words). */
export function parseCards(text: string): AiCard[] {
  const t = String(text || '');
  const a = t.indexOf('{'); const b = t.lastIndexOf('}');
  let parsed: any;
  try { parsed = JSON.parse(a >= 0 && b > a ? t.slice(a, b + 1) : t); } catch { throw new Error("The AI's answer was garbled. Try again."); }
  const cards = Array.isArray(parsed) ? parsed : parsed?.cards;
  if (!Array.isArray(cards)) throw new Error("The AI's answer was garbled. Try again.");
  return cards.slice(0, 60);
}

/** Reads the cards in a photo (a data: URL) with the person's own AI. */
export async function readCards(ai: OwnAi, dataUrl: string): Promise<AiCard[]> {
  const { prompt, schema } = await getReader();
  const m = /^data:(image\/[a-z+]+);base64,(.+)$/.exec(dataUrl);
  if (!m) throw new Error('That photo could not be prepared. Try again.');
  const [, mediaType, b64] = m;
  const model = ai.model || PROVIDERS[ai.provider].defaultModel;
  if (ai.provider === 'anthropic') {
    const effort = /^claude-(opus|fable|sonnet-5|haiku-5)/.test(model) ? { effort: 'low' } : {};
    const r = await call(ai, 'https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...anthropicHeaders(ai.key) },
      body: JSON.stringify({
        model, max_tokens: 8000,
        output_config: { ...effort, format: { type: 'json_schema', schema } },
        messages: [{ role: 'user', content: [{ type: 'image', source: { type: 'base64', media_type: mediaType, data: b64 } }, { type: 'text', text: prompt }] }],
      }),
    });
    if (r.stop_reason === 'refusal') throw new Error("The AI couldn't read that photo. Try another picture.");
    if (r.stop_reason === 'max_tokens') throw new Error('Too many cards in one photo. Try fewer at a time.');
    return parseCards((r.content || []).filter((c: any) => c.type === 'text').map((c: any) => c.text).join(''));
  }
  if (ai.provider === 'gemini') {
    const r = await call(ai, `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': ai.key },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ inline_data: { mime_type: mediaType, data: b64 } }, { text: prompt }] }],
        generationConfig: { responseMimeType: 'application/json', responseSchema: geminiSchema(schema) },
      }),
    });
    const cand = r.candidates?.[0];
    if (!cand || cand.finishReason === 'SAFETY' || cand.finishReason === 'PROHIBITED_CONTENT') throw new Error("The AI couldn't read that photo. Try another picture.");
    if (cand.finishReason === 'MAX_TOKENS') throw new Error('Too many cards in one photo. Try fewer at a time.');
    return parseCards((cand.content?.parts || []).map((p: any) => p.text || '').join(''));
  }
  // OpenAI and OpenRouter speak the same language.
  const url = ai.provider === 'openai' ? 'https://api.openai.com/v1/chat/completions' : 'https://openrouter.ai/api/v1/chat/completions';
  const extra: Record<string, string> = ai.provider === 'openrouter' ? { 'HTTP-Referer': location.origin, 'X-Title': 'Card Shop HQ' } : {};
  const r = await call(ai, url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${ai.key}`, ...extra },
    body: JSON.stringify({
      model,
      messages: [{ role: 'user', content: [{ type: 'text', text: prompt }, { type: 'image_url', image_url: { url: dataUrl } }] }],
      response_format: { type: 'json_schema', json_schema: { name: 'cards', strict: true, schema } },
    }),
  });
  const msg = r.choices?.[0]?.message;
  if (!msg || msg.refusal) throw new Error("The AI couldn't read that photo. Try another picture.");
  if (r.choices[0].finish_reason === 'length') throw new Error('Too many cards in one photo. Try fewer at a time.');
  return parseCards(typeof msg.content === 'string' ? msg.content : (msg.content || []).map((c: any) => c.text || '').join(''));
}

/** Checks a key works (a free request that lists models), before we save it. */
export async function testKey(ai: OwnAi): Promise<void> {
  const H = (h: Record<string, string>) => ({ method: 'GET', headers: h });
  if (ai.provider === 'anthropic') await call(ai, 'https://api.anthropic.com/v1/models?limit=1', H(anthropicHeaders(ai.key)));
  else if (ai.provider === 'openai') await call(ai, 'https://api.openai.com/v1/models', H({ authorization: `Bearer ${ai.key}` }));
  else if (ai.provider === 'gemini') await call(ai, 'https://generativelanguage.googleapis.com/v1beta/models?pageSize=1', H({ 'x-goog-api-key': ai.key }));
  else await call(ai, 'https://openrouter.ai/api/v1/key', H({ authorization: `Bearer ${ai.key}` }));
}

/**
 * Reads a photo with the person's own AI when they turned it on.
 * Returns what to send to our server (card details or the error), or null to use shop credits instead.
 */
export async function ownReading(photo: { url: string; data?: string }): Promise<OwnResult | null> {
  const ai = activeOwnAi();
  if (!ai) return null;
  const model = ai.model || PROVIDERS[ai.provider].defaultModel;
  try {
    const data = photo.data ?? await urlToDataUrl(photo.url);
    return { provider: ai.provider, model, cards: await readCards(ai, data) };
  } catch (e: any) {
    return { provider: ai.provider, model, error: String(e?.message || 'Your AI could not read that photo.').slice(0, 300) };
  }
}

async function urlToDataUrl(url: string): Promise<string> {
  const res = await fetch(url, { credentials: 'same-origin' });
  if (!res.ok) throw new Error('Could not open that photo. Try again.');
  const blob = await res.blob();
  return new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => resolve(String(fr.result));
    fr.onerror = () => reject(new Error('Could not open that photo. Try again.'));
    fr.readAsDataURL(blob);
  });
}

// ---------------- OpenRouter one-tap connect (OAuth with PKCE, no key to copy) ----------------
const b64url = (buf: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
export const OPENROUTER_CALLBACK = '/connect/openrouter';

export async function startOpenRouter() {
  const verifier = b64url(crypto.getRandomValues(new Uint8Array(32)));
  const challenge = b64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
  sessionStorage.setItem('cardshop-or-verifier', verifier);
  const cb = `${location.origin}${OPENROUTER_CALLBACK}`;
  location.assign(`https://openrouter.ai/auth?callback_url=${encodeURIComponent(cb)}&code_challenge=${challenge}&code_challenge_method=S256`);
}

/** Second half: OpenRouter sent us back with ?code=…; swap it for the person's key (browser ↔ OpenRouter only). */
export async function finishOpenRouter(code: string): Promise<string> {
  const verifier = sessionStorage.getItem('cardshop-or-verifier');
  sessionStorage.removeItem('cardshop-or-verifier');
  if (!verifier) throw new Error('That connection link expired. Tap "Connect with OpenRouter" again.');
  const ai: OwnAi = { provider: 'openrouter', key: '', model: '', on: true };
  const r = await call(ai, 'https://openrouter.ai/api/v1/auth/keys', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ code, code_verifier: verifier, code_challenge_method: 'S256' }),
  });
  if (!r?.key) throw new Error("OpenRouter didn't send a key back. Try connecting again.");
  return String(r.key);
}
