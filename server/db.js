// What's in My Fridge — database layer (libsql).
// One driver, two modes: local SQLite file for dev, Turso (hosted SQLite)
// for production. Same SQL dialect either way — that is the point.
//   Local:  file:./data/fridge.db  (default)
//   Hosted: TURSO_DATABASE_URL=libsql://... + TURSO_AUTH_TOKEN=...
const { createClient } = require('@libsql/client');
const fs = require('fs');
const path = require('path');

const DB_URL = process.env.TURSO_DATABASE_URL
  || `file:${path.join(__dirname, '..', 'data', 'fridge.db')}`;

if (!process.env.TURSO_DATABASE_URL) {
  fs.mkdirSync(path.join(__dirname, '..', 'data'), { recursive: true });
}

const db = createClient({
  url: DB_URL,
  authToken: process.env.TURSO_AUTH_TOKEN || undefined,
});

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  plan TEXT NOT NULL DEFAULT 'free',
  trial_ends_at TEXT,
  premium_until TEXT,
  stripe_customer_id TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id),
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  list TEXT NOT NULL CHECK (list IN ('fridge', 'pantry')),
  barcode TEXT NOT NULL,
  name TEXT NOT NULL,
  brand TEXT NOT NULL DEFAULT '',
  image_url TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT 'Other',
  quantity INTEGER NOT NULL DEFAULT 1,
  added_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(user_id, list, barcode)
);
CREATE TABLE IF NOT EXISTS lookups (
  barcode TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  brand TEXT NOT NULL DEFAULT '',
  image_url TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT 'Other',
  fetched_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS fridge_shares (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  owner_id INTEGER NOT NULL REFERENCES users(id),
  member_email TEXT NOT NULL,
  member_id INTEGER REFERENCES users(id),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(owner_id, member_email)
);
CREATE INDEX IF NOT EXISTS idx_items_user_list ON items(user_id, list);
CREATE INDEX IF NOT EXISTS idx_items_user_barcode ON items(user_id, barcode);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_shares_member_email ON fridge_shares(member_email);
CREATE INDEX IF NOT EXISTS idx_shares_member_id ON fridge_shares(member_id);
-- AI recipe cache: one row per household owner — the last AI generation
-- for a given fridge-contents hash. A repeat request with the same items
-- is served from here instantly instead of calling OpenAI again.
CREATE TABLE IF NOT EXISTS ai_recipe_cache (
  owner_id INTEGER PRIMARY KEY,
  items_hash TEXT NOT NULL,
  recipes_json TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
`;

// libsql/SQLite has no ALTER TABLE ... IF NOT EXISTS, so check the columns
// first. This is what makes the premium migration safe to run against the
// live Turso database, which was created before these columns existed.
async function ensureColumn(table, column, ddl) {
  const r = await db.execute({ sql: `PRAGMA table_info(${table})` });
  const names = new Set(r.rows.map((row) => row.name));
  if (!names.has(column)) {
    await db.execute({ sql: `ALTER TABLE ${table} ADD COLUMN ${column} ${ddl}` });
  }
}

async function init() {
  await db.executeMultiple(SCHEMA);
  // Migrations for databases created before the premium columns existed.
  await ensureColumn('users', 'plan', `TEXT NOT NULL DEFAULT 'free'`);
  await ensureColumn('users', 'trial_ends_at', 'TEXT');
  await ensureColumn('users', 'premium_until', 'TEXT');
  await ensureColumn('users', 'stripe_customer_id', 'TEXT');
  // Expiry dates (Dec 1): items scanned in before this column existed
  // simply have no expiry — the client treats a missing date as "no date".
  await ensureColumn('items', 'expires_at', 'TEXT');
  // Profile settings (Dec 1): display name + profile picture. Existing
  // users have NULL for both — the client falls back to the email prefix
  // for the name and an initial for the picture.
  await ensureColumn('users', 'username', 'TEXT');
  await ensureColumn('users', 'avatar_data_url', 'TEXT');
}

module.exports = { db, init };
