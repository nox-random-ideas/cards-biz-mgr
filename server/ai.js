import Anthropic from '@anthropic-ai/sdk';
import { getSettings } from './db.js';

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

const CARD_SCHEMA = {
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

const PROMPT = `You are helping a young Pokémon card seller add cards to their inventory.
Identify every Pokémon TCG card or sealed product visible in this photo (there may be one card or a whole grid of cards).
For each one, read the name, set and collector number from the card itself (bottom corner). Use the set symbol and card design to name the set when the text is too small.
If a card is in a graded slab, read the grading company and grade from the label.
Guess condition only from what you can see (whitening, scratches, creases); use "unknown" if you can't tell.
Never invent a collector number: leave it empty if you can't read it, and lower your confidence.
List the cards in reading order (left to right, top to bottom).`;

export class AiError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}

export function createAi({ db, clientFactory }) {
  const getKey = () => process.env.ANTHROPIC_API_KEY || db.prepare("SELECT value FROM secrets WHERE key = 'anthropic_api_key'").get()?.value || '';

  function monthSpendMicro(month = new Date().toISOString().slice(0, 7)) {
    return db.prepare('SELECT COALESCE(SUM(cost_micro),0) AS t FROM ai_usage WHERE substr(date,1,7) = ?').get(month).t;
  }

  function record({ feature, model, usage, ok = true, note = '' }) {
    const cost = costMicro(model, usage);
    db.prepare(`INSERT INTO ai_usage (date, feature, model, input_tokens, output_tokens, cost_micro, ok, note) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(new Date().toISOString().slice(0, 10), feature, model || AI_MODEL,
        (usage?.input_tokens || 0) + (usage?.cache_creation_input_tokens || 0) + (usage?.cache_read_input_tokens || 0),
        usage?.output_tokens || 0, cost, ok ? 1 : 0, note.slice(0, 300));
    return cost;
  }

  function status() {
    const s = getSettings(db);
    const key = getKey();
    return {
      configured: Boolean(key),
      source: process.env.ANTHROPIC_API_KEY ? 'server' : key ? 'app' : null,
      keyHint: key ? `…${key.slice(-4)}` : '',
      model: AI_MODEL,
      monthSpendMicro: monthSpendMicro(),
      monthlyBudgetCents: s.aiMonthlyBudgetCents,
    };
  }

  async function identify({ image, mediaType }) {
    const key = getKey();
    if (!key) throw new AiError('AI is not set up yet. Add an Anthropic API key in Settings → AI.', 400);
    const s = getSettings(db);
    if (s.aiMonthlyBudgetCents > 0 && monthSpendMicro() >= s.aiMonthlyBudgetCents * 10000) {
      throw new AiError('This month\'s AI budget is used up. You can raise it in Settings → AI.', 402);
    }
    const client = clientFactory ? clientFactory(key) : new Anthropic({ apiKey: key, maxRetries: 2, timeout: 90_000 });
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
      } else if (e instanceof Anthropic.AuthenticationError) {
        throw new AiError('The Anthropic API key was rejected. Check it in Settings → AI.', 400);
      } else if (e instanceof Anthropic.RateLimitError) {
        throw new AiError('The AI is busy right now. Try again in a minute.', 429);
      } else if (e instanceof Anthropic.APIError) {
        throw new AiError(`AI request failed (${e.status ?? 'network'}). Try again.`, 502);
      } else {
        throw new AiError('Could not reach the AI service. Check the internet connection and try again.', 502);
      }
    }

    const cost = record({ feature: 'identify', model: response.model, usage: response.usage, ok: response.stop_reason !== 'refusal' });
    if (response.stop_reason === 'refusal') throw new AiError("The AI couldn't read that photo. Try another picture.", 422);
    if (response.stop_reason === 'max_tokens') throw new AiError('Too many cards in one photo. Try fewer at a time.', 422);
    const text = response.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
    let parsed;
    try { parsed = JSON.parse(text); } catch { throw new AiError("The AI's answer was garbled. Try again.", 502); }
    const cards = Array.isArray(parsed?.cards) ? parsed.cards.slice(0, 60) : [];
    return { cards, costMicro: cost, model: response.model };
  }

  return { identify, status, record, monthSpendMicro, getKey };
}
