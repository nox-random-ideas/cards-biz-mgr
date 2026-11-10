import express from 'express';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import compression from 'compression';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dataDir, backupDaily } from './db.js';
import { createAuth, loadSecret, envEmails } from './auth.js';
import { createApi, EXPENSE_CATEGORIES } from './api.js';
import { createCatalog } from './catalog.js';
import { createAi } from './ai.js';
import { createBilling } from './billing.js';
import { createDeals, createFirecrawl } from './deals.js';
import { createPublic, createStorefront, STOREFRONT_GLOBAL_SCHEMA } from './storefront.js';
import { createPhotos } from './photos.js';
import { createExtras } from './extras.js';
import { createIntake } from './intake.js';
import { openGlobal, ShopRegistry, createPlatform, migrateLegacy, rateLimit, isAdult, TERMS_VERSION, PRIVACY_VERSION } from './platform.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export const DEFAULT_LEGAL = {
  appName: 'Card Shop HQ',
  publisherName: '',
  contactEmail: '',
  jurisdiction: '',
  hostingRegion: 'the United States (Microsoft Azure, West US 2)',
};

export function createApp({
  dir, devLogin = false, googleClientId = '', secret, secureCookies = false, fetchImpl, aiClientFactory,
  signupMode = 'open', allowedEmails = [], legal = {}, photoQuotaBytes = 500 * 1024 * 1024, authRateMax = 20,
  aiKey = process.env.ANTHROPIC_API_KEY || '', billing: billingConfig = {}, platformAdmins = [],
  firecrawlKey = process.env.FIRECRAWL_API_KEY || '', firecrawlFetch, dealsRateMax = 30, firecrawlCreditMicro = Number(process.env.FIRECRAWL_CREDIT_MICRO) || 5300,
}) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  app.use(helmet({
    contentSecurityPolicy: {
      useDefaults: true,
      directives: {
        'script-src': ["'self'", 'https://accounts.google.com/gsi/client'],
        'frame-src': ["'self'", 'https://accounts.google.com/gsi/'],
        // Plus the AI companies people can connect their own key for (called straight from their browser).
        'connect-src': ["'self'", 'https://accounts.google.com/gsi/', 'https://api.anthropic.com', 'https://api.openai.com', 'https://generativelanguage.googleapis.com', 'https://openrouter.ai'],
        'style-src': ["'self'", "'unsafe-inline'", 'https://accounts.google.com/gsi/style'],
        'img-src': ["'self'", 'data:', 'blob:', 'https:'],
        'upgrade-insecure-requests': secureCookies ? [] : null,
      },
    },
    // Google's sign-in popup needs to talk back to this window.
    crossOriginOpenerPolicy: { policy: 'same-origin-allow-popups' },
    crossOriginEmbedderPolicy: false,
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
  }));
  app.use(compression());
  app.use(cookieParser());
  app.use(express.json({ limit: '10mb' }));

  const g = openGlobal(dir);
  const catalog = createCatalog({ db: g, fetchImpl });
  // Credits can only be bought if an adult admin exists to confirm payments.
  const adminEmails = platformAdmins.map((e) => String(e).toLowerCase());
  const canBuy = () => adminEmails.length > 0 && g.prepare(`SELECT birth_ym FROM users WHERE lower(email) IN (${adminEmails.map(() => '?').join(',')})`).all(...adminEmails).some((u) => isAdult(u));
  const billing = createBilling({ g, config: billingConfig, secret, canBuy });
  g.exec(STOREFRONT_GLOBAL_SCHEMA);
  const firecrawl = createFirecrawl({ firecrawlKey, fetchImpl: firecrawlFetch || fetch, creditMicro: firecrawlCreditMicro });
  const registry = new ShopRegistry({
    dir,
    build: (shop) => {
      const r = express.Router();
      const api = createApi(shop.db);
      const ai = createAi({ db: shop.db, clientFactory: aiClientFactory, platformKey: aiKey, billing, shopId: shop.id });
      r.use(createStorefront({ g, db: shop.db, shopId: shop.id, photosDir: shop.photosDir })); // first: it watches show changes
      r.use(api);
      r.use(createPhotos(shop.photosDir, photoQuotaBytes));
      r.use(createDeals({ db: shop.db, catalog, billing, shopId: shop.id, firecrawl }));
      r.use(createIntake({ db: shop.db, catalog, ai, photosDir: shop.photosDir, insertItem: api.insertItem }));
      r.use(createExtras({ db: shop.db, catalog, ai, billing, shopId: shop.id, photosDir: shop.photosDir, insertItem: api.insertItem, outItem: api.outItem, expenseCategories: EXPENSE_CATEGORIES }));
      return r;
    },
  });
  let platform;
  const auth = createAuth({ g, secret, googleClientId, devLogin, secureCookies, signupAllowed: (e) => platform.signupAllowed(e) });
  platform = createPlatform({ g, registry, auth, signupMode, allowedEmails, secureCookies, billing, platformAdmins });
  const legalInfo = { ...DEFAULT_LEGAL, ...legal, termsVersion: TERMS_VERSION, privacyVersion: PRIVACY_VERSION };

  app.get('/api/health', (req, res) => res.json({ ok: true }));
  app.get('/api/config', (req, res) => res.json({ googleClientId, devLogin, signupMode, legal: legalInfo }));

  // Very simple CSRF guard: state-changing API calls must come from our own page
  // (custom header can't be set cross-site without CORS, which we never allow).
  app.use('/api', (req, res, next) => {
    if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method) && req.get('x-requested-with') !== 'cardshop') {
      return res.status(403).json({ error: 'Blocked request' });
    }
    next();
  });
  const authLimit = rateLimit({ windowMs: 60e3, max: authRateMax, bucket: 'auth' });
  app.post('/api/auth/google', authLimit, (req, res, next) => auth.googleLogin(req, res).catch(next));
  app.post('/api/auth/dev', authLimit, auth.devLoginHandler);
  app.post('/api/auth/logout', auth.logout);
  app.post('/api/ai/identify', rateLimit({ windowMs: 60e3, max: 20, bucket: 'ai' }));
  app.post('/api/deals/:what', rateLimit({ windowMs: 60e3, max: dealsRateMax, bucket: 'deals' }));
  app.post('/api/photos', rateLimit({ windowMs: 60e3, max: 60, bucket: 'photos' }));
  app.post('/api/intakes/:id/photos', rateLimit({ windowMs: 60e3, max: 40, bucket: 'scan' }));

  // Public shop pages (no sign-in). Only what each shop chose to publish.
  const publicPages = createPublic({ g, registry });
  // Pictures are many per page (and cached), so they get their own, bigger allowance.
  const imgLimit = rateLimit({ windowMs: 60e3, max: 1200, bucket: 'public-img' });
  const pageLimit = rateLimit({ windowMs: 60e3, max: 120, bucket: 'public' });
  app.use('/api/public', (req, res, next) => (/\/img\//.test(req.path) ? imgLimit : pageLimit)(req, res, next));
  app.use('/api', publicPages.router);
  app.use('/api', platform.router);
  app.use('/api', platform.shopGate);
  app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));

  const dist = path.resolve(__dirname, '..', 'dist');
  if (fs.existsSync(dist)) {
    app.use(express.static(dist, {
      index: false,
      setHeaders: (res, file) => {
        if (file.includes(`${path.sep}assets${path.sep}`)) res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      },
    }));
    const indexHtml = fs.readFileSync(path.join(dist, 'index.html'), 'utf8');
    const esc = (t) => String(t).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
    app.get('/{*splat}', (req, res) => {
      res.setHeader('Cache-Control', 'no-cache');
      // Shop pages get their own title + preview card when the link is shared (iMessage, Instagram, Discord…).
      const m = req.path.match(/^\/s\/([a-z0-9-]{3,30})\/?$/);
      const row = m ? publicPages.published(m[1]) : null;
      if (!row) return res.type('html').send(indexHtml);
      const title = `${row.name || row.shop_name} · Card Shop HQ`;
      const desc = row.tagline || 'Pokémon cards, live shows and more. Come say hi!';
      const base = `${req.protocol}://${req.get('host')}`;
      const tags = [
        `<meta property="og:title" content="${esc(title)}">`, `<meta property="og:description" content="${esc(desc)}">`,
        `<meta property="og:type" content="website">`, `<meta property="og:url" content="${esc(`${base}/s/${row.slug}`)}">`,
        row.avatar ? `<meta property="og:image" content="${esc(`${base}/api/public/s/${row.slug}/img/${row.avatar}`)}">` : '',
        `<meta name="twitter:card" content="summary">`, `<meta name="description" content="${esc(desc)}">`,
      ].join('');
      res.type('html').send(indexHtml.replace(/<title>[^<]*<\/title>/, `<title>${esc(title)}</title>`).replace('</head>', `${tags}</head>`));
    });
  }

  app.use((err, req, res, next) => { // eslint-disable-line no-unused-vars
    console.error(err);
    if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Bad request' });
    if (err.type === 'entity.too.large') return res.status(413).json({ error: 'That upload is too big.' });
    res.status(500).json({ error: 'Something went wrong on the server.' });
  });

  app.locals.g = g;
  app.locals.registry = registry;
  app.locals.platformAdmins = platformAdmins;
  return app;
}

/** Daily backups of the accounts database and every shop. */
export function backupAll(app) {
  const { g, registry } = app.locals;
  backupDaily(g, 'global');
  for (const { id } of g.prepare('SELECT id FROM shops').all()) {
    try { backupDaily(registry.get(id).db); } catch (e) { console.error('backup failed for shop', id, e); }
  }
}

const envList = (name) => (process.env[name] || '').split(',').map((e) => e.trim().toLowerCase()).filter(Boolean);

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const isAzure = Boolean(process.env.WEBSITE_SITE_NAME);
  const devLogin = process.env.DEV_LOGIN === '1' && !isAzure && process.env.NODE_ENV !== 'production';
  const dir = dataDir();
  // The Google Client ID and legal details are public, so they can live in app-config.json.
  let fileConfig = {};
  try { fileConfig = JSON.parse(fs.readFileSync(path.resolve(__dirname, '..', 'app-config.json'), 'utf8')); } catch { /* optional */ }
  const googleClientId = (process.env.GOOGLE_CLIENT_ID || fileConfig.googleClientId || '').trim();
  const allowedEmails = envEmails();
  const migrated = migrateLegacy(dir, allowedEmails);
  if (migrated) console.log(`Upgraded the single-shop database to accounts: shop #${migrated.shopId}, ${migrated.members} member(s).`);
  const app = createApp({
    dir,
    devLogin,
    googleClientId,
    secret: loadSecret(dir),
    secureCookies: isAzure || process.env.SECURE_COOKIES === '1',
    signupMode: (process.env.SIGNUP_MODE || fileConfig.signupMode || 'open') === 'invite' ? 'invite' : 'open',
    allowedEmails,
    legal: fileConfig.legal || {},
    billing: fileConfig.billing || {},
    // Who can add credits to shops: PLATFORM_ADMINS, else the first ALLOWED_EMAILS address (the original owner).
    platformAdmins: envList('PLATFORM_ADMINS').length ? envList('PLATFORM_ADMINS') : allowedEmails.slice(0, 1),
  });
  backupAll(app);
  setInterval(() => backupAll(app), 6 * 3600e3).unref();
  const port = Number(process.env.PORT || 3000);
  app.listen(port, () => {
    console.log(`Card Shop HQ running on http://localhost:${port} (data: ${dir})`);
    if (devLogin) console.log('DEV_LOGIN is on: a "Dev sign in" button is shown. Never enable this in production.');
    if (!googleClientId) console.log('GOOGLE_CLIENT_ID is not set: Google sign-in is disabled.');
    if (!app.locals.platformAdmins.length) console.log('No PLATFORM_ADMINS (or ALLOWED_EMAILS): nobody can approve credit packs, so buying credits is hidden.');
    if (!process.env.ANTHROPIC_API_KEY) console.log('ANTHROPIC_API_KEY is not set: AI credits are off (people can still connect their own AI).');
  });
}
