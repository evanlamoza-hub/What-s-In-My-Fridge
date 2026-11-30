// What's in My Fridge — standalone public app server.
// Node + Express + SQLite (libsql: local file in dev, Turso hosted in prod).
// Free accounts (email + password), per-account fridge + pantry, camera
// barcode scanning (product lookup via free Open Food Facts), Bluetooth
// scanner listening mode (keyboard-wedge), store mode, tappable quantities,
// and recipes matched locally from what you actually have — all $0.
const express = require('express');
const path = require('path');
const cookieParser = require('cookie-parser');
const { db, init } = require('./db');
const {
  COOKIE_NAME,
  hashPassword,
  checkPassword,
  isValidEmail,
  createSession,
  destroySession,
  sessionCookieOptions,
  attachUser,
  requireAuth,
} = require('./auth');
const { lookupBarcode } = require('./lookup');
const { matchRecipes, aiRecipes } = require('./recipes');

const app = express();
app.use(express.json({ limit: '2mb' }));
app.use(cookieParser());
app.use(attachUser);
app.use(express.static(path.join(__dirname, '..', 'public')));

app.get('/', (req, res) => res.sendFile(path.join(__dirname, '..', 'public', 'index.html')));

// ---------- auth ----------
app.post('/api/auth/signup', async (req, res) => {
  const { email, password } = req.body || {};
  if (!isValidEmail(email)) return res.status(400).json({ error: 'Enter a valid email address' });
  if (!password || String(password).length < 6) return res.status(400).json({ error: 'Password must be at least 6 characters' });
  const existing = await db.execute({
    sql: 'SELECT id FROM users WHERE email = ?',
    args: [String(email).toLowerCase().trim()],
  });
  if (existing.rows.length) return res.status(409).json({ error: 'An account with that email already exists — sign in instead' });
  const hash = await hashPassword(String(password));
  const r = await db.execute({
    sql: 'INSERT INTO users (email, password_hash) VALUES (?, ?)',
    args: [String(email).toLowerCase().trim(), hash],
  });
  const userId = Number(r.lastInsertRowid);
  const token = await createSession(userId);
  res.cookie(COOKIE_NAME, token, sessionCookieOptions());
  res.status(201).json({ user: { id: userId, email: String(email).toLowerCase().trim() } });
});

app.post('/api/auth/signin', async (req, res) => {
  const { email, password } = req.body || {};
  if (!isValidEmail(email) || !password) return res.status(400).json({ error: 'Email and password are required' });
  const r = await db.execute({
    sql: 'SELECT * FROM users WHERE email = ?',
    args: [String(email).toLowerCase().trim()],
  });
  const user = r.rows[0];
  if (!user || !(await checkPassword(String(password), user.password_hash))) {
    return res.status(401).json({ error: 'Wrong email or password' });
  }
  const token = await createSession(user.id);
  res.cookie(COOKIE_NAME, token, sessionCookieOptions());
  res.json({ user: { id: user.id, email: user.email } });
});

app.post('/api/auth/signout', async (req, res) => {
  await destroySession(req.cookies && req.cookies[COOKIE_NAME]);
  res.clearCookie(COOKIE_NAME, { path: '/' });
  res.json({ ok: true });
});

app.get('/api/me', (req, res) => {
  if (!req.user) return res.json({ user: null });
  res.json({ user: { id: req.user.id, email: req.user.email } });
});

// ---------- items ----------
function rowToItem(r) {
  return {
    id: r.id,
    list: r.list,
    barcode: r.barcode,
    name: r.name,
    brand: r.brand,
    imageUrl: r.image_url,
    category: r.category,
    quantity: r.quantity,
    addedAt: r.added_at,
  };
}

app.get('/api/items', requireAuth, async (req, res) => {
  const list = req.query.list === 'pantry' ? 'pantry' : 'fridge';
  const r = await db.execute({
    sql: 'SELECT * FROM items WHERE user_id = ? AND list = ? ORDER BY category, name',
    args: [req.user.id, list],
  });
  res.json({ items: r.rows.map(rowToItem) });
});

app.get('/api/items/all', requireAuth, async (req, res) => {
  const r = await db.execute({
    sql: 'SELECT * FROM items WHERE user_id = ? ORDER BY list, category, name',
    args: [req.user.id],
  });
  res.json({ items: r.rows.map(rowToItem) });
});

// Scan a barcode into a list. mode: 'in' (add), 'out' (remove one),
// 'toggle' (listening mode: add if absent, remove if present).
app.post('/api/scan', requireAuth, async (req, res) => {
  const { barcode, list, mode } = req.body || {};
  const targetList = list === 'pantry' ? 'pantry' : 'fridge';
  const scanMode = ['in', 'out', 'toggle'].includes(mode) ? mode : 'in';
  const code = String(barcode || '').trim();
  if (!code) return res.status(400).json({ error: 'barcode is required' });

  const product = await lookupBarcode(code);
  const existing = await db.execute({
    sql: 'SELECT * FROM items WHERE user_id = ? AND list = ? AND barcode = ?',
    args: [req.user.id, targetList, code],
  });
  const row = existing.rows[0];
  const now = new Date().toISOString();

  let action;
  if (scanMode === 'toggle') {
    action = row ? 'out' : 'in';
  } else {
    action = scanMode;
  }

  if (action === 'in') {
    if (row) {
      await db.execute({
        sql: 'UPDATE items SET quantity = quantity + 1, updated_at = ? WHERE id = ?',
        args: [now, row.id],
      });
    } else {
      await db.execute({
        sql: `INSERT INTO items (user_id, list, barcode, name, brand, image_url, category, quantity, added_at, updated_at)
              VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
        args: [req.user.id, targetList, code, product.name, product.brand, product.image_url, product.category, now, now],
      });
    }
  } else {
    // 'out'
    if (!row) return res.json({ action: 'not-found', product, list: targetList });
    if (row.quantity > 1) {
      await db.execute({
        sql: 'UPDATE items SET quantity = quantity - 1, updated_at = ? WHERE id = ?',
        args: [now, row.id],
      });
    } else {
      await db.execute({ sql: 'DELETE FROM items WHERE id = ?', args: [row.id] });
    }
  }

  const after = await db.execute({
    sql: 'SELECT * FROM items WHERE user_id = ? AND list = ? AND barcode = ?',
    args: [req.user.id, targetList, code],
  });
  res.json({
    action: action === 'in' ? (row ? 'increased' : 'added') : (row && row.quantity > 1 ? 'decreased' : 'removed'),
    product,
    list: targetList,
    item: after.rows[0] ? rowToItem(after.rows[0]) : null,
  });
});

app.post('/api/items/:id/quantity', requireAuth, async (req, res) => {
  const quantity = Math.floor(Number(req.body && req.body.quantity));
  if (!Number.isFinite(quantity) || quantity < 0 || quantity > 999) {
    return res.status(400).json({ error: 'quantity must be 0–999' });
  }
  const cur = await db.execute({
    sql: 'SELECT * FROM items WHERE id = ? AND user_id = ?',
    args: [req.params.id, req.user.id],
  });
  if (!cur.rows.length) return res.status(404).json({ error: 'Item not found' });
  if (quantity === 0) {
    await db.execute({ sql: 'DELETE FROM items WHERE id = ?', args: [req.params.id] });
    return res.json({ removed: true, item: null });
  }
  await db.execute({
    sql: 'UPDATE items SET quantity = ?, updated_at = ? WHERE id = ?',
    args: [quantity, new Date().toISOString(), req.params.id],
  });
  const after = await db.execute({ sql: 'SELECT * FROM items WHERE id = ?', args: [req.params.id] });
  res.json({ removed: false, item: rowToItem(after.rows[0]) });
});

app.delete('/api/items/:id', requireAuth, async (req, res) => {
  await db.execute({
    sql: 'DELETE FROM items WHERE id = ? AND user_id = ?',
    args: [req.params.id, req.user.id],
  });
  res.json({ ok: true });
});

// ---------- lookup + store check ----------
app.get('/api/lookup/:barcode', requireAuth, async (req, res) => {
  const product = await lookupBarcode(req.params.barcode);
  if (!product) return res.status(400).json({ error: 'Invalid barcode' });
  res.json({ product });
});

app.get('/api/store-check/:barcode', requireAuth, async (req, res) => {
  const code = String(req.params.barcode).trim();
  const r = await db.execute({
    sql: 'SELECT * FROM items WHERE user_id = ? AND barcode = ?',
    args: [req.user.id, code],
  });
  const product = await lookupBarcode(code);
  res.json({
    product,
    have: r.rows.map(rowToItem),
  });
});

// ---------- demo seed (example items only — clearly labelled) ----------
app.post('/api/demo-seed', requireAuth, async (req, res) => {
  const now = new Date().toISOString();
  const examples = [
    { barcode: '049000050103', name: 'Coke Zero', brand: 'Coca-Cola', category: 'Drinks' },
    { barcode: '00944698', name: 'Classic Hummus', brand: "Trader Joe's", category: 'Condiments' },
  ];
  for (const ex of examples) {
    await db.execute({
      sql: `INSERT OR IGNORE INTO items (user_id, list, barcode, name, brand, image_url, category, quantity, added_at, updated_at)
            VALUES (?, 'fridge', ?, ?, ?, '', ?, 1, ?, ?)`,
      args: [req.user.id, ex.barcode, ex.name, ex.brand, ex.category, now, now],
    });
  }
  const r = await db.execute({
    sql: 'SELECT * FROM items WHERE user_id = ? AND list = ? ORDER BY category, name',
    args: [req.user.id, 'fridge'],
  });
  res.json({ items: r.rows.map(rowToItem) });
});

// ---------- recipes ----------
app.get('/api/recipes', requireAuth, async (req, res) => {
  const r = await db.execute({
    sql: 'SELECT * FROM items WHERE user_id = ?',
    args: [req.user.id],
  });
  const items = r.rows.map(rowToItem);
  res.json({
    aiAvailable: Boolean(process.env.OPENAI_API_KEY),
    itemCount: items.length,
    recipes: matchRecipes(items),
  });
});

app.post('/api/recipes/ai', requireAuth, async (req, res) => {
  if (!process.env.OPENAI_API_KEY) {
    return res.status(501).json({ error: 'AI recipes need an OPENAI_API_KEY — the built-in recipes work without one' });
  }
  const r = await db.execute({
    sql: 'SELECT * FROM items WHERE user_id = ?',
    args: [req.user.id],
  });
  const recipes = await aiRecipes(r.rows.map(rowToItem));
  if (!recipes) return res.status(502).json({ error: 'AI recipes are unavailable right now — try the built-in recipes' });
  res.json({ recipes });
});

// ---------- health ----------
app.get('/api/health', (req, res) => res.json({
  ok: true,
  db: process.env.TURSO_DATABASE_URL ? 'turso' : 'sqlite-file',
  ai: process.env.OPENAI_API_KEY ? 'openai' : 'local-recipes',
}));

const PORT = process.env.PORT || 3000;
init().then(() => {
  app.listen(PORT, () => {
    console.log(`What's in My Fridge running on http://localhost:${PORT}`);
    console.log(`  db: ${process.env.TURSO_DATABASE_URL ? 'Turso (hosted)' : 'SQLite file ./data/fridge.db'}`);
    console.log(`  recipes: ${process.env.OPENAI_API_KEY ? 'local + OpenAI' : 'local (no key needed)'}`);
    console.log('  lookup: Open Food Facts (free, no key)');
  });
}).catch((err) => {
  console.error('Failed to start:', err);
  process.exit(1);
});
