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
CREATE INDEX IF NOT EXISTS idx_items_user_list ON items(user_id, list);
CREATE INDEX IF NOT EXISTS idx_items_user_barcode ON items(user_id, barcode);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
`;

async function init() {
  await db.executeMultiple(SCHEMA);
}

module.exports = { db, init };
