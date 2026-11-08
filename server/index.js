import express from 'express';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import compression from 'compression';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { openDb, dataDir, backupDaily } from './db.js';
import { createAuth, loadSecret } from './auth.js';
import { createApi, EXPENSE_CATEGORIES } from './api.js';
import { createCatalog } from './catalog.js';
import { createAi } from './ai.js';
import { createPhotos } from './photos.js';
import { createExtras } from './extras.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export function createApp({ db, devLogin = false, googleClientId = '', secret, secureCookies = false, photosDir, fetchImpl, aiClientFactory }) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  app.use(helmet({
    contentSecurityPolicy: {
      useDefaults: true,
      directives: {
        'script-src': ["'self'", 'https://accounts.google.com/gsi/client'],
        'frame-src': ["'self'", 'https://accounts.google.com/gsi/'],
        'connect-src': ["'self'", 'https://accounts.google.com/gsi/'],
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

  const auth = createAuth({ db, secret, googleClientId, devLogin, secureCookies });

  app.get('/api/health', (req, res) => res.json({ ok: true }));
  app.get('/api/config', (req, res) => res.json({ googleClientId, devLogin }));
  app.get('/api/me', (req, res) => {
    const u = auth.currentUser(req);
    res.json({ user: u || null });
  });
  app.post('/api/auth/google', (req, res, next) => auth.googleLogin(req, res).catch(next));
  app.post('/api/auth/dev', auth.devLoginHandler);
  app.post('/api/auth/logout', auth.logout);

  // Very simple CSRF guard: state-changing API calls must come from our own page
  // (custom header can't be set cross-site without CORS, which we never allow).
  app.use('/api', (req, res, next) => {
    if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method) && req.get('x-requested-with') !== 'cardshop') {
      return res.status(403).json({ error: 'Blocked request' });
    }
    next();
  });
  const api = createApi(db);
  const catalog = createCatalog({ db, fetchImpl });
  const ai = createAi({ db, clientFactory: aiClientFactory });
  const pDir = photosDir || path.join(path.dirname(db.file && db.file !== ':memory:' ? db.file : path.resolve('data', 'x')), 'photos');
  app.use('/api', auth.requireUser, api);
  app.use('/api', auth.requireUser, createPhotos(pDir));
  app.use('/api', auth.requireUser, createExtras({
    db, catalog, ai, photosDir: pDir, insertItem: api.insertItem, outItem: api.outItem, expenseCategories: EXPENSE_CATEGORIES,
  }));
  app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));

  const dist = path.resolve(__dirname, '..', 'dist');
  if (fs.existsSync(dist)) {
    app.use(express.static(dist, {
      index: false,
      setHeaders: (res, file) => {
        if (file.includes(`${path.sep}assets${path.sep}`)) res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      },
    }));
    app.get('/{*splat}', (req, res) => {
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(path.join(dist, 'index.html'));
    });
  }

  app.use((err, req, res, next) => { // eslint-disable-line no-unused-vars
    console.error(err);
    if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Bad request' });
    res.status(500).json({ error: 'Something went wrong on the server.' });
  });
  return app;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const isAzure = Boolean(process.env.WEBSITE_SITE_NAME);
  const devLogin = process.env.DEV_LOGIN === '1' && !isAzure && process.env.NODE_ENV !== 'production';
  const db = openDb();
  // The Google Client ID is public (every visitor's browser sees it), so it may live in
  // app-config.json in the repo. An App Service setting GOOGLE_CLIENT_ID overrides it.
  let fileConfig = {};
  try { fileConfig = JSON.parse(fs.readFileSync(path.resolve(__dirname, '..', 'app-config.json'), 'utf8')); } catch { /* optional */ }
  const googleClientId = (process.env.GOOGLE_CLIENT_ID || fileConfig.googleClientId || '').trim();
  const app = createApp({
    db,
    devLogin,
    googleClientId,
    secret: loadSecret(dataDir()),
    secureCookies: isAzure || process.env.SECURE_COOKIES === '1',
  });
  backupDaily(db);
  setInterval(() => backupDaily(db), 6 * 3600e3).unref();
  const port = Number(process.env.PORT || 3000);
  app.listen(port, () => {
    console.log(`Card Shop HQ running on http://localhost:${port} (data: ${db.file})`);
    if (devLogin) console.log('DEV_LOGIN is on: a "Dev sign in" button is shown. Never enable this in production.');
    if (!googleClientId) console.log('GOOGLE_CLIENT_ID is not set: Google sign-in is disabled.');
  });
}
