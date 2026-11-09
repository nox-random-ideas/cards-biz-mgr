import Anthropic from '@anthropic-ai/sdk';
import { z } from 'zod';

export const AI_MODEL = 'claude-opus-5-5';

// US$ per million tokens. Used to record what each AI call cost.
const PRICES = {
  'claude-opus-5-5': { in: 4, out: 20, cacheWrite: 5, cacheRead: 0.2 },
  'claude-opus-5': { in: 5, out: 25, cacheWrite: 6.25, cacheRead: 0.5 },
  'claude-opus-4-8': { in: 5, out: 25, cacheWrite: 6.25, cacheRead: 0.5 },
  'claude-sonnet-5-5': { in: 2, out: 10, cacheWrite: 2.5, cacheRead: 0.2 },
  'claude-haiku-5-5': { in: 0.1, out: 0.5, cacheWrite: 0.125, cacheRead: 0.01 },
};

/** Cost of one response in micro-dollars (1,000,000 = $1). */
export function costMicro(model, usage = {}) {
  const key = Object.keys(PRICES).find((k) => String(model || '').startsWith(k)) || AI_MODEL;
  const p = PRICES[key];
  const tokens = (n) => (Number.isFinite(n) ? n : 0);
  return Math.round(
    tokens(usage.input_tokens) * p.in
    + tokens(usage.output_tokens) * p.out
    + tokens(usage.cache_creation_input_tokens) * p.cacheWrite
    + tokens(usage.cache_read_input_tokens) * p.cacheRead,
  );
}

export const CARD_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['cards'],
  properties: {
    cards: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['name', 'set_name', 'card_number', 'category', 'variant', 'is_graded', 'grading_company', 'grade', 'condition_guess', 'language', 'confidence', 'notes'],
        properties: {
          name: { type: 'string', description: 'Card name exactly as printed, including suffixes like ex, V, VMAX, GX' },
          set_name: { type: 'string', description: 'Expansion/set name if identifiable from symbol, set code or design; empty if unknown' },
          card_number: { type: 'string', description: 'Collector number as printed, e.g. 125/197 or TG05/TG30; empty if not visible' },
          category: { type: 'string', enum: ['card', 'sealed', 'other'] },
          variant: { type: 'string', enum: ['normal', 'holo', 'reverse_holo', 'full_art', 'special_illustration', 'promo', 'unknown'] },
          is_graded: { type: 'boolean' },
          grading_company: { type: 'string', description: 'PSA, CGC, BGS, SGC or empty' },
          grade: { type: 'string', description: 'Grade on the slab label, e.g. 10 or 9.5; empty if not graded' },
          condition_guess: { type: 'string', enum: ['NM', 'LP', 'MP', 'HP', 'DMG', 'unknown'] },
          language: { type: 'string', description: 'Card language, e.g. English, Japanese' },
          confidence: { type: 'string', enum: ['high', 'medium', 'low'] },
          notes: { type: 'string', description: 'Short note for the seller, e.g. visible damage or what was unclear; empty if nothing' },
        },
      },
    },
  },
};

export const PROMPT = `You are helping a young Pokémon card seller add cards to their inventory.
Identify every Pokémon TCG card or sealed product visible in this photo (there may be one card or a whole grid of cards).
For each one, read the name, set and collector number from the card itself (bottom corner). Use the set symbol and card design to name the set when the text is too small.
If a card is in a graded slab, read the grading company and grade from the label.
Guess condition only from what you can see (whitening, scratches, creases); use "unknown" if you can't tell.
Never invent a collector number: leave it empty if you can't read it, and lower your confidence.
List the cards in reading order (left to right, top to bottom).`;

export class AiError extends Error {
  constructor(message, status = 400, code) { super(message); this.status = status; this.code = code; }
}

// Cards read by the person's own AI (in their browser). We only check the shape;
// anything odd is replaced with a safe default instead of failing the whole photo.
const str = (max) => z.string().catch('').transform((v) => v.slice(0, max));
export const ownCardSchema = z.object({
  name: str(120), set_name: str(120), card_number: str(40),
  category: z.enum(['card', 'sealed', 'other']).catch('card'),
  variant: z.enum(['normal', 'holo', 'reverse_holo', 'full_art', 'special_illustration', 'promo', 'unknown']).catch('unknown'),
  is_graded: z.boolean().catch(false), grading_company: str(20), grade: str(10),
  condition_guess: z.enum(['NM', 'LP', 'MP', 'HP', 'DMG', 'unknown']).catch('unknown'),
  language: str(30), confidence: z.enum(['high', 'medium', 'low']).catch('low'), notes: str(300),
});
export const ownResultSchema = z.object({
  provider: z.enum(['anthropic', 'openai', 'gemini', 'openrouter']),
  model: z.string().max(100).catch(''),
  cards: z.array(z.unknown()).max(60).optional(),
  error: z.string().max(300).optional(),
}).transform((o) => ({
  ...o,
  cards: o.cards ? o.cards.map((c) => ownCardSchema.safeParse(c)).filter((r) => r.success && r.data.name.trim()).map((r) => r.data) : undefined,
}));

/**
 * Card reading with the platform's AI, paid for with the shop's credits.
 * (People who bring their own AI read cards in their browser; see ownResultSchema.)
 */
export function createAi({ db, clientFactory, platformKey = '', billing, shopId }) {
  const available = () => Boolean(platformKey);
  // Keys are never stored on our server any more: AI is either our credits or the person's own key in their browser.
  db.prepare("DELETE FROM secrets WHERE key = 'anthropic_api_key'").run();

  function record({ feature, model, usage, ok = true, note = '', via = 'credits', credits = 0 }) {
    return db.prepare(`INSERT INTO ai_usage (date, feature, model, input_tokens, output_tokens, cost_micro, ok, note, via, credits) VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?, ?)`)
      .run(new Date().toISOString().slice(0, 10), feature, model || AI_MODEL,
        (usage?.input_tokens || 0) + (usage?.cache_creation_input_tokens || 0) + (usage?.cache_read_input_tokens || 0),
        usage?.output_tokens || 0, ok ? 1 : 0, note.slice(0, 300), via, credits).lastInsertRowid;
  }

  /** A scan done with the person's own AI: logged for their history (no tokens, no cost to us). */
  function recordOwn({ provider, model, ok, cards }) {
    record({ feature: 'identify', model: `${provider}${model ? `:${model}` : ''}`.slice(0, 100), ok, note: ok ? `${cards} card(s)` : 'failed', via: 'own' });
  }

  function status() {
    return { model: AI_MODEL, shopAi: available(), ...billing.shopView(shopId) };
  }

  async function identify({ image, mediaType, userId }) {
    if (!available()) throw new AiError("Card Shop HQ's AI isn't switched on yet. Connect your own AI in Settings → AI.", 503, 'NO_SHOP_AI');
    let use;
    try { use = billing.charge({ shopId, userId, feature: 'identify' }); } catch (e) { throw new AiError(e.message, e.status || 402, e.code); }
    let costMicro = 0;
    try {
      const client = clientFactory ? clientFactory(platformKey) : new Anthropic({ apiKey: platformKey, maxRetries: 2, timeout: 90_000 });
      const base = {
        model: AI_MODEL,
        max_tokens: 8000,
        // Reading a card is a simple job: low effort keeps it fast and cheap.
        output_config: { effort: 'low', format: { type: 'json_schema', schema: CARD_SCHEMA } },
        messages: [{
          role: 'user',
          content: [
            { type: 'image', source: { type: 'base64', media_type: mediaType, data: image.toString('base64') } },
            { type: 'text', text: PROMPT },
          ],
        }],
      };

      let response;
      try {
        // If the main model declines, the API retries on a fallback model automatically.
        response = await client.beta.messages.create({ ...base, betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' });
      } catch (e) {
        if (e instanceof Anthropic.BadRequestError && /fallback|beta/i.test(e.message)) {
          response = await client.messages.create(base);
        } else throw e;
      }
      costMicro = costMicroOf(response);
      billing.setCost(use.id, costMicro);
      if (response.stop_reason === 'refusal') throw new AiError("The AI couldn't read that photo. Try another picture.", 422);
      if (response.stop_reason === 'max_tokens') throw new AiError('Too many cards in one photo. Try fewer at a time.', 422);
      const text = response.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
      let parsed;
      try { parsed = JSON.parse(text); } catch { throw new AiError("The AI's answer was garbled. Try again.", 502); }
      const cards = Array.isArray(parsed?.cards) ? parsed.cards.slice(0, 60) : [];
      // You only pay for photos where cards were found.
      if (!cards.length) billing.refund(use.id, 'no cards found');
      const rowId = record({ feature: 'identify', model: response.model, usage: response.usage, ok: true, credits: cards.length ? use.credits : 0, note: cards.length ? '' : 'no cards found (refunded)' });
      return { cards, credits: cards.length ? use.credits : 0, useId: use.id, rowId, balance: billing.balance(shopId), model: response.model };
    } catch (e) {
      billing.refund(use.id, 'AI failed');
      if (costMicro) billing.setCost(use.id, costMicro);
      record({ feature: 'identify', model: AI_MODEL, ok: false, note: 'failed (refunded)' });
      if (e instanceof AiError) throw e;
      if (e instanceof Anthropic.RateLimitError) throw new AiError('The AI is busy right now. Try again in a minute.', 429);
      if (e instanceof Anthropic.AuthenticationError) { console.error('Platform AI key rejected'); throw new AiError("Card Shop HQ's AI is having trouble. Your credits were given back. Try again later.", 503); }
      if (e instanceof Anthropic.APIError) throw new AiError(`AI request failed (${e.status ?? 'network'}). Your credits were given back. Try again.`, 502);
      throw new AiError('Could not reach the AI service. Your credits were given back. Try again.', 502);
    }
  }

    /** Gives back the credits for a reading whose cards could not be saved after all. */
  function refund({ useId, rowId }, note) {
    if (!useId) return;
    billing.refund(useId, note);
    if (rowId) db.prepare("UPDATE ai_usage SET credits = 0, note = ? WHERE id = ?").run(`${note} (refunded)`.slice(0, 300), rowId);
  }

  return { identify, status, record, recordOwn, available, refund };
}

const costMicroOf = (response) => costMicro(response.model, response.usage);
