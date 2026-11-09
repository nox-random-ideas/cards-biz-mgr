import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';

export const DEFAULT_SETTINGS = {
  businessName: 'My Card Shop',
  ownerName: '',
  currency: 'USD',
  startingCashCents: 0,
  monthlyProfitGoalCents: 20000,
  // Fee rules per platform. commissionPct applies to the item price,
  // processingPct applies to item price + shipping charged, fixedCents per order.
  // These are editable in Settings because platforms change their fees.
  platforms: [
    { id: 'whatnot', name: 'Whatnot', commissionPct: 8, processingPct: 2.9, fixedCents: 30 },
    { id: 'ebay', name: 'eBay', commissionPct: 13.25, processingPct: 0, fixedCents: 40 },
    { id: 'tcgplayer', name: 'TCGplayer', commissionPct: 10.75, processingPct: 2.5, fixedCents: 30 },
    { id: 'inperson', name: 'In person / card show', commissionPct: 0, processingPct: 0, fixedCents: 0 },
    { id: 'other', name: 'Other', commissionPct: 0, processingPct: 0, fixedCents: 0 },
  ],
  showChecklist: [
    'Pick the cards for the show',
    'Sleeve + toploader everything',
    'Schedule the show on Whatnot',
    'Post about it on socials',
    'Set up camera, light & phone charger',
    'Have mailers + labels ready',
  ],
  extraEmails: [],
  aiMonthlyBudgetCents: 1000,
  defaultPlatform: 'whatnot',
  targetProfitPct: 30,
  // How asking prices are set from market price when cards are added.
  listPricePct: 100,
  listRounding: 'exact',
  bulkValueCents: 5,
};

const SCHEMA = `
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS users (
  email TEXT PRIMARY KEY,
  name TEXT,
  picture TEXT,
  last_login TEXT
);
CREATE TABLE IF NOT EXISTS items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  set_name TEXT NOT NULL DEFAULT '',
  card_number TEXT NOT NULL DEFAULT '',
  kind TEXT NOT NULL DEFAULT 'single',
  condition TEXT NOT NULL DEFAULT 'NM',
  qty INTEGER NOT NULL DEFAULT 1,
  cost_cents INTEGER NOT NULL DEFAULT 0,
  price_cents INTEGER NOT NULL DEFAULT 0,
  location TEXT NOT NULL DEFAULT '',
  image_url TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS shows (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  date TEXT NOT NULL,
  time TEXT NOT NULL DEFAULT '',
  platform TEXT NOT NULL DEFAULT 'whatnot',
  status TEXT NOT NULL DEFAULT 'planned',
  checklist TEXT NOT NULL DEFAULT '[]',
  notes TEXT NOT NULL DEFAULT '',
  peak_viewers INTEGER,
  new_followers INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS sales (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  date TEXT NOT NULL,
  platform TEXT NOT NULL DEFAULT 'whatnot',
  show_id INTEGER REFERENCES shows(id) ON DELETE SET NULL,
  buyer TEXT NOT NULL DEFAULT '',
  title TEXT NOT NULL DEFAULT '',
  price_cents INTEGER NOT NULL DEFAULT 0,
  shipping_charged_cents INTEGER NOT NULL DEFAULT 0,
  fees_cents INTEGER NOT NULL DEFAULT 0,
  shipping_cost_cents INTEGER NOT NULL DEFAULT 0,
  notes TEXT NOT NULL DEFAULT '',
  external_id TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS sale_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  sale_id INTEGER NOT NULL REFERENCES sales(id) ON DELETE CASCADE,
  item_id INTEGER REFERENCES items(id) ON DELETE SET NULL,
  name TEXT NOT NULL DEFAULT '',
  qty INTEGER NOT NULL DEFAULT 1,
  unit_cost_cents INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS expenses (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  date TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'other',
  amount_cents INTEGER NOT NULL,
  vendor TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS channel_stats (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  date TEXT NOT NULL,
  channel TEXT NOT NULL,
  followers INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_sales_date ON sales(date);
CREATE INDEX IF NOT EXISTS idx_sales_show ON sales(show_id);
CREATE INDEX IF NOT EXISTS idx_sale_items_sale ON sale_items(sale_id);
CREATE INDEX IF NOT EXISTS idx_sale_items_item ON sale_items(item_id);
CREATE INDEX IF NOT EXISTS idx_expenses_date ON expenses(date);
CREATE INDEX IF NOT EXISTS idx_channel_stats ON channel_stats(channel, date);
CREATE TABLE IF NOT EXISTS lots (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  date TEXT NOT NULL,
  vendor TEXT NOT NULL DEFAULT '',
  total_cost_cents INTEGER NOT NULL DEFAULT 0,
  method TEXT NOT NULL DEFAULT 'value',
  expense_id INTEGER REFERENCES expenses(id) ON DELETE SET NULL,
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS pack_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  pack_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  item_id INTEGER REFERENCES items(id) ON DELETE SET NULL,
  name TEXT NOT NULL DEFAULT '',
  qty INTEGER NOT NULL DEFAULT 1,
  unit_cost_cents INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS recurring (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  category TEXT NOT NULL DEFAULT 'overhead',
  amount_cents INTEGER NOT NULL,
  vendor TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  day INTEGER NOT NULL DEFAULT 1,
  start_month TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS ai_usage (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts TEXT NOT NULL DEFAULT (datetime('now')),
  date TEXT NOT NULL,
  feature TEXT NOT NULL,
  model TEXT NOT NULL,
  input_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  cost_micro INTEGER NOT NULL DEFAULT 0,
  ok INTEGER NOT NULL DEFAULT 1,
  note TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS secrets (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_ai_usage_date ON ai_usage(date);
CREATE INDEX IF NOT EXISTS idx_pack_items_pack ON pack_items(pack_id);
CREATE TABLE IF NOT EXISTS intakes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  status TEXT NOT NULL DEFAULT 'open',
  source TEXT NOT NULL DEFAULT 'own',
  vendor TEXT NOT NULL DEFAULT '',
  cost_cents INTEGER NOT NULL DEFAULT 0,
  method TEXT NOT NULL DEFAULT 'value',
  sealed_item_id INTEGER,
  sealed_qty INTEGER NOT NULL DEFAULT 1,
  date TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  lot_id INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  committed_at TEXT
);
CREATE TABLE IF NOT EXISTS intake_rows (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  intake_id INTEGER NOT NULL REFERENCES intakes(id) ON DELETE CASCADE,
  photo TEXT NOT NULL DEFAULT '',
  ai TEXT NOT NULL DEFAULT 'null',
  matches TEXT NOT NULL DEFAULT '[]',
  catalog_id TEXT NOT NULL DEFAULT '',
  name TEXT NOT NULL DEFAULT '',
  set_name TEXT NOT NULL DEFAULT '',
  card_number TEXT NOT NULL DEFAULT '',
  rarity TEXT NOT NULL DEFAULT '',
  image_url TEXT NOT NULL DEFAULT '',
  kind TEXT NOT NULL DEFAULT 'single',
  condition TEXT NOT NULL DEFAULT 'NM',
  variant TEXT NOT NULL DEFAULT '',
  qty INTEGER NOT NULL DEFAULT 1,
  market_cents INTEGER,
  price_cents INTEGER NOT NULL DEFAULT 0,
  price_locked INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'ready',
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_intake_rows ON intake_rows(intake_id);
`;

export function dataDir() {
  if (process.env.DATA_DIR) return process.env.DATA_DIR;
  // On Azure App Service (Linux) only /home survives restarts and deploys.
  if (process.env.WEBSITE_SITE_NAME) return '/home/data';
  return path.resolve('data');
}

export function openDb(file) {
  const dbFile = file ?? path.join(dataDir(), 'cards.db');
  if (dbFile !== ':memory:') fs.mkdirSync(path.dirname(dbFile), { recursive: true });
  const db = new Database(dbFile);
  // Azure's /home is a network share: WAL needs shared memory, so use the
  // classic rollback journal there. Single app instance = safe.
  db.pragma('journal_mode = DELETE');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');
  db.exec(SCHEMA);
  migrate(db);
  db.file = dbFile;
  return db;
}

function addColumn(db, table, column, def) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);
  if (!cols.includes(column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${def}`);
}

/** Additive, idempotent schema upgrades for databases created by older versions. */
function migrate(db) {
  addColumn(db, 'ai_usage', 'via', "TEXT NOT NULL DEFAULT ''"); // credits | own | purchase ('' = older shop key)
  addColumn(db, 'ai_usage', 'credits', 'INTEGER NOT NULL DEFAULT 0');
  addColumn(db, 'items', 'photos', "TEXT NOT NULL DEFAULT '[]'");
  addColumn(db, 'items', 'catalog_id', "TEXT NOT NULL DEFAULT ''");
  addColumn(db, 'items', 'rarity', "TEXT NOT NULL DEFAULT ''");
  addColumn(db, 'items', 'market_cents', 'INTEGER');
  addColumn(db, 'items', 'market_updated', 'TEXT');
  addColumn(db, 'items', 'lot_id', 'INTEGER REFERENCES lots(id) ON DELETE SET NULL');
  addColumn(db, 'items', 'opened_qty', 'INTEGER NOT NULL DEFAULT 0');
  addColumn(db, 'intakes', 'created_by', 'INTEGER');
  addColumn(db, 'expenses', 'recurring_id', 'INTEGER REFERENCES recurring(id) ON DELETE SET NULL');
  db.exec('CREATE INDEX IF NOT EXISTS idx_items_lot ON items(lot_id)');
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_expenses_recurring ON expenses(recurring_id, date) WHERE recurring_id IS NOT NULL');
}

export function getSettings(db) {
  const rows = db.prepare('SELECT key, value FROM settings').all();
  const s = structuredClone(DEFAULT_SETTINGS);
  for (const r of rows) {
    try { s[r.key] = JSON.parse(r.value); } catch { /* ignore bad row */ }
  }
  return s;
}

export function saveSettings(db, patch) {
  const stmt = db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');
  const tx = db.transaction((p) => {
    for (const [k, v] of Object.entries(p)) {
      if (k in DEFAULT_SETTINGS && v !== undefined) stmt.run(k, JSON.stringify(v));
    }
  });
  tx(patch);
  return getSettings(db);
}

/** Copies the database once a day into data/backups, keeping the last 14. */
export function backupDaily(db, prefix = 'cards') {
  if (!db.file || db.file === ':memory:') return;
  const dir = path.join(path.dirname(db.file), 'backups');
  fs.mkdirSync(dir, { recursive: true });
  const today = new Date().toISOString().slice(0, 10);
  const target = path.join(dir, `${prefix}-${today}.db`);
  if (fs.existsSync(target)) return;
  return db.backup(target).then(() => {
    const files = fs.readdirSync(dir).filter((f) => f.startsWith(`${prefix}-`) && f.endsWith('.db')).sort();
    for (const f of files.slice(0, Math.max(0, files.length - 14))) fs.rmSync(path.join(dir, f));
  }).catch((e) => console.error('backup failed', e));
}
