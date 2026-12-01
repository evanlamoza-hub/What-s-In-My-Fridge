// What's in My Fridge — standalone public app server.
// Node + Express + SQLite (libsql: local file in dev, Turso hosted in prod).
// Free accounts (email + password), per-account fridge + pantry, camera
// barcode scanning (product lookup via free Open Food Facts), Bluetooth
// scanner listening mode (keyboard-wedge), store mode, tappable quantities,
// and recipes matched locally from what you actually have — all $0.
// Premium ($4.99/month, 7-day free trial): family sharing (one shared
// fridge per household) + AI recipes. The founder is Premium free forever.
// See server/premium.js. Stripe checkout is not wired yet.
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
const { defaultExpiryDate, isValidDateString } = require('./expiry');
const { matchRecipes, itemsHash, matchAllRecipes, streamAiRecipes } = require('./recipes');
const {
  isFounderEmail,
  trialEndsAt,
  householdOwnerId,
  isPremium,
  planInfo,
} = require('./premium');

const app = express();
app.use(express.json({ limit: '2mb' }));
app.use(cookieParser());
app.use(attachUser);
app.use(express.static(path.join(__dirname, '..', 'public')));

// Digital Asset Links for the Android app (Trusted Web Activity).
// express.static ignores dotfiles by default, so /.well-known must be
// served explicitly. The SHA-256 fingerprint must match the release
// keystore — see public/.well-known/assetlinks.json.
app.get('/.well-known/assetlinks.json', (req, res) => {
  res.type('application/json');
  // send() ignores dotfiles by default — .well-known needs dotfiles: 'allow'.
  res.sendFile(path.join(__dirname, '..', 'public', '.well-known', 'assetlinks.json'), { dotfiles: 'allow' });
});

app.get('/', (req, res) => res.sendFile(path.join(__dirname, '..', 'public', 'index.html')));

// What the client sees for a user: identity + plan. Username and avatar
// are NULL for accounts created before profile settings existed.
async function userJson(db, user) {
  return {
    id: user.id,
    email: user.email,
    username: user.username || null,
    avatarDataUrl: user.avatar_data_url || null,
    ...(await planInfo(db, user)),
  };
}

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
  // New accounts start a 7-day free Premium trial. The founder is Premium
  // free forever and skips the trial.
  const emailNorm = String(email).toLowerCase().trim();
  const founder = isFounderEmail(emailNorm);
  const plan = founder ? 'founder' : 'free';
  const trialEnds = founder ? null : trialEndsAt();
  const r = await db.execute({
    sql: 'INSERT INTO users (email, password_hash, plan, trial_ends_at) VALUES (?, ?, ?, ?)',
    args: [emailNorm, hash, plan, trialEnds],
  });
  const userId = Number(r.lastInsertRowid);
  const token = await createSession(userId);
  res.cookie(COOKIE_NAME, token, sessionCookieOptions());
  const created = await db.execute({ sql: 'SELECT * FROM users WHERE id = ?', args: [userId] });
  res.status(201).json({ user: await userJson(db, created.rows[0]) });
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
  res.json({ user: await userJson(db, user) });
});

app.post('/api/auth/signout', async (req, res) => {
  await destroySession(req.cookies && req.cookies[COOKIE_NAME]);
  res.clearCookie(COOKIE_NAME, { path: '/' });
  res.json({ ok: true });
});

app.get('/api/me', async (req, res) => {
  if (!req.user) return res.json({ user: null });
  res.json({ user: await userJson(db, req.user) });
});

// ---------- profile settings (free for everyone) ----------
// Change the display name and/or profile picture. The picture arrives as
// a data URL the client already resized to a small square JPEG — never a
// raw multi-MB upload. Send username: '' or avatarDataUrl: null to clear.
app.post('/api/profile', requireAuth, async (req, res) => {
  const { username, avatarDataUrl } = req.body || {};
  const updates = [];
  const args = [];
  if (username !== undefined) {
    const name = String(username || '').trim();
    if (name.length > 50) return res.status(400).json({ error: 'Username must be 50 characters or fewer' });
    updates.push('username = ?');
    args.push(name || null);
  }
  if (avatarDataUrl !== undefined) {
    if (avatarDataUrl !== null) {
      if (typeof avatarDataUrl !== 'string' || avatarDataUrl.length > 500000) {
        return res.status(400).json({ error: 'Picture is too large' });
      }
      if (!/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(avatarDataUrl)) {
        return res.status(400).json({ error: 'Picture must be a JPEG, PNG or WebP image' });
      }
    }
    updates.push('avatar_data_url = ?');
    args.push(avatarDataUrl);
  }
  if (!updates.length) return res.status(400).json({ error: 'Nothing to update' });
  args.push(req.user.id);
  await db.execute({ sql: `UPDATE users SET ${updates.join(', ')} WHERE id = ?`, args });
  const r = await db.execute({ sql: 'SELECT * FROM users WHERE id = ?', args: [req.user.id] });
  res.json({ user: await userJson(db, r.rows[0]) });
});

// Change password: the current password must check out first. The session
// stays valid — changing a password does not sign the user out.
app.post('/api/auth/change-password', requireAuth, async (req, res) => {
  const { currentPassword, newPassword } = req.body || {};
  if (!currentPassword || !newPassword) {
    return res.status(400).json({ error: 'Current and new passwords are required' });
  }
  if (String(newPassword).length < 8) {
    return res.status(400).json({ error: 'New password must be at least 8 characters' });
  }
  const r = await db.execute({
    sql: 'SELECT password_hash FROM users WHERE id = ?',
    args: [req.user.id],
  });
  const row = r.rows[0];
  if (!row || !(await checkPassword(String(currentPassword), row.password_hash))) {
    return res.status(400).json({ error: 'Current password is incorrect' });
  }
  const hash = await hashPassword(String(newPassword));
  await db.execute({ sql: 'UPDATE users SET password_hash = ? WHERE id = ?', args: [hash, req.user.id] });
  res.json({ ok: true });
});

// ---------- premium ----------
async function requirePremium(req, res, next) {
  if (await isPremium(db, req.user)) return next();
  return res.status(402).json({
    error: 'That is a Premium feature — your 7-day free trial includes it. Go Premium for $4.99/month.',
    upgrade: true,
  });
}

// Checkout is not wired yet: never charge, just say so honestly.
app.post('/api/premium/subscribe', requireAuth, async (req, res) => {
  res.json({
    status: 'coming_soon',
    message: 'Secure checkout is being set up — your trial keeps you on Premium meanwhile.',
  });
});

// Resolve whose fridge/pantry this request reads and writes: an accepted
// family member acts on the household owner's lists.
async function attachHousehold(req, res, next) {
  try {
    req.ownerId = await householdOwnerId(db, req.user.id);
  } catch (err) {
    req.ownerId = req.user.id;
  }
  next();
}

// ---------- family sharing ----------
// Invite a family member to share your fridge. Premium (or an active
// trial, or the founder) only — free users get a 402 upgrade message.
// The invitee signs up / signs in with the invited email, then accepts.
app.post('/api/share/invite', requireAuth, async (req, res) => {
  const email = String(req.body?.email || '').toLowerCase().trim();
  if (!isValidEmail(email)) return res.status(400).json({ error: 'Enter a valid email address' });
  if (email === String(req.user.email).toLowerCase()) {
    return res.status(400).json({ error: 'That is your own email — invite a family member instead' });
  }
  if (!(await isPremium(db, req.user))) {
    return res.status(402).json({
      error: 'Family sharing is a Premium feature — start your 7-day free trial to invite family.',
      upgrade: true,
    });
  }
  // Only the owner of a household can invite — a member invites into their
  // own (empty) lists otherwise, which would strand the new member.
  if ((await householdOwnerId(db, req.user.id)) !== req.user.id) {
    return res.status(400).json({ error: 'Only the owner of a shared fridge can invite family' });
  }
  const existing = await db.execute({
    sql: 'SELECT id, status FROM fridge_shares WHERE owner_id = ? AND member_email = ?',
    args: [req.user.id, email],
  });
  if (existing.rows.length) {
    return res.status(409).json({
      error: existing.rows[0].status === 'accepted'
        ? 'That person is already sharing your fridge'
        : 'Invite already sent — waiting for them to accept',
    });
  }
  const r = await db.execute({
    sql: `INSERT INTO fridge_shares (owner_id, member_email, status)
          VALUES (?, ?, 'pending')`,
    args: [req.user.id, email],
  });
  res.status(201).json({
    share: { id: Number(r.lastInsertRowid), memberEmail: email, status: 'pending' },
  });
});

// Accept an invite sent to the signed-in user's email.
app.post('/api/share/accept', requireAuth, async (req, res) => {
  const shareId = Number(req.body?.shareId);
  if (!Number.isFinite(shareId)) return res.status(400).json({ error: 'shareId is required' });
  const r = await db.execute({
    sql: `SELECT s.*, u.email AS owner_email FROM fridge_shares s
          JOIN users u ON u.id = s.owner_id WHERE s.id = ?`,
    args: [shareId],
  });
  const share = r.rows[0];
  if (!share) return res.status(404).json({ error: 'Invite not found' });
  if (String(share.member_email).toLowerCase() !== String(req.user.email).toLowerCase()) {
    return res.status(403).json({ error: 'This invite was sent to a different email address' });
  }
  if (share.status === 'accepted') return res.json({ ok: true, already: true, ownerEmail: share.owner_email });
  await db.execute({
    sql: `UPDATE fridge_shares SET status = 'accepted', member_id = ? WHERE id = ?`,
    args: [req.user.id, shareId],
  });
  res.json({ ok: true, ownerEmail: share.owner_email });
});

app.get('/api/share/list', requireAuth, async (req, res) => {
  const sent = await db.execute({
    sql: `SELECT id, member_email, status, created_at FROM fridge_shares
          WHERE owner_id = ? ORDER BY created_at DESC`,
    args: [req.user.id],
  });
  const received = await db.execute({
    sql: `SELECT s.id, s.status, s.created_at, u.email AS owner_email
          FROM fridge_shares s JOIN users u ON u.id = s.owner_id
          WHERE s.member_email = ? ORDER BY s.created_at DESC`,
    args: [String(req.user.email).toLowerCase()],
  });
  res.json({
    sent: sent.rows.map((s) => ({ id: s.id, memberEmail: s.member_email, status: s.status, createdAt: s.created_at })),
    received: received.rows.map((s) => ({ id: s.id, ownerEmail: s.owner_email, status: s.status, createdAt: s.created_at })),
  });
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
    expiresAt: r.expires_at || null,
    addedAt: r.added_at,
  };
}

app.get('/api/items', requireAuth, attachHousehold, async (req, res) => {
  const list = req.query.list === 'pantry' ? 'pantry' : 'fridge';
  const r = await db.execute({
    sql: 'SELECT * FROM items WHERE user_id = ? AND list = ? ORDER BY category, name',
    args: [req.ownerId, list],
  });
  res.json({ items: r.rows.map(rowToItem) });
});

app.get('/api/items/all', requireAuth, attachHousehold, async (req, res) => {
  const r = await db.execute({
    sql: 'SELECT * FROM items WHERE user_id = ? ORDER BY list, category, name',
    args: [req.ownerId],
  });
  res.json({ items: r.rows.map(rowToItem) });
});

// Scan a barcode into a list. mode: 'in' (add), 'out' (remove one),
// 'toggle' (listening mode: add if absent, remove if present).
app.post('/api/scan', requireAuth, attachHousehold, async (req, res) => {
  const { barcode, list, mode } = req.body || {};
  const targetList = list === 'pantry' ? 'pantry' : 'fridge';
  const scanMode = ['in', 'out', 'toggle'].includes(mode) ? mode : 'in';
  const code = String(barcode || '').trim();
  if (!code) return res.status(400).json({ error: 'barcode is required' });

  const product = await lookupBarcode(code);
  const existing = await db.execute({
    sql: 'SELECT * FROM items WHERE user_id = ? AND list = ? AND barcode = ?',
    args: [req.ownerId, targetList, code],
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
      // New item: it gets an expiry date automatically from its shelf
      // life — no typing. Re-scanning a product you already have just
      // bumps the count and keeps the original expiry.
      const expiresAt = defaultExpiryDate(product.category, product.name);
      await db.execute({
        sql: `INSERT INTO items (user_id, list, barcode, name, brand, image_url, category, quantity, expires_at, added_at, updated_at)
              VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`,
        args: [req.ownerId, targetList, code, product.name, product.brand, product.image_url, product.category, expiresAt, now, now],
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
    args: [req.ownerId, targetList, code],
  });
  res.json({
    action: action === 'in' ? (row ? 'increased' : 'added') : (row && row.quantity > 1 ? 'decreased' : 'removed'),
    product,
    list: targetList,
    item: after.rows[0] ? rowToItem(after.rows[0]) : null,
  });
});

app.post('/api/items/:id/quantity', requireAuth, attachHousehold, async (req, res) => {
  const quantity = Math.floor(Number(req.body && req.body.quantity));
  if (!Number.isFinite(quantity) || quantity < 0 || quantity > 999) {
    return res.status(400).json({ error: 'quantity must be 0–999' });
  }
  const cur = await db.execute({
    sql: 'SELECT * FROM items WHERE id = ? AND user_id = ?',
    args: [req.params.id, req.ownerId],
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

app.post('/api/items/:id/expiry', requireAuth, attachHousehold, async (req, res) => {
  // Change (or clear) an item's expiry date. Body: { expiresAt: 'YYYY-MM-DD' | null }.
  const expiresAt = req.body && req.body.expiresAt;
  if (expiresAt !== null && !isValidDateString(expiresAt)) {
    return res.status(400).json({ error: 'expiresAt must be a YYYY-MM-DD date or null' });
  }
  const cur = await db.execute({
    sql: 'SELECT * FROM items WHERE id = ? AND user_id = ?',
    args: [req.params.id, req.ownerId],
  });
  if (!cur.rows.length) return res.status(404).json({ error: 'Item not found' });
  await db.execute({
    sql: 'UPDATE items SET expires_at = ?, updated_at = ? WHERE id = ?',
    args: [expiresAt, new Date().toISOString(), req.params.id],
  });
  const after = await db.execute({ sql: 'SELECT * FROM items WHERE id = ?', args: [req.params.id] });
  res.json({ item: rowToItem(after.rows[0]) });
});

app.delete('/api/items/:id', requireAuth, attachHousehold, async (req, res) => {
  await db.execute({
    sql: 'DELETE FROM items WHERE id = ? AND user_id = ?',
    args: [req.params.id, req.ownerId],
  });
  res.json({ ok: true });
});

// ---------- lookup + store check ----------
app.get('/api/lookup/:barcode', requireAuth, async (req, res) => {
  const product = await lookupBarcode(req.params.barcode);
  if (!product) return res.status(400).json({ error: 'Invalid barcode' });
  res.json({ product });
});

app.get('/api/store-check/:barcode', requireAuth, attachHousehold, async (req, res) => {
  const code = String(req.params.barcode).trim();
  const r = await db.execute({
    sql: 'SELECT * FROM items WHERE user_id = ? AND barcode = ?',
    args: [req.ownerId, code],
  });
  const product = await lookupBarcode(code);
  res.json({
    product,
    have: r.rows.map(rowToItem),
  });
});

// ---------- demo seed (example items only — clearly labelled) ----------
app.post('/api/demo-seed', requireAuth, attachHousehold, async (req, res) => {
  const now = new Date().toISOString();
  const examples = [
    { barcode: '049000050103', name: 'Coke Zero', brand: 'Coca-Cola', category: 'Drinks' },
    { barcode: '00944698', name: 'Classic Hummus', brand: "Trader Joe's", category: 'Condiments' },
  ];
  for (const ex of examples) {
    await db.execute({
      sql: `INSERT OR IGNORE INTO items (user_id, list, barcode, name, brand, image_url, category, quantity, expires_at, added_at, updated_at)
            VALUES (?, 'fridge', ?, ?, ?, '', ?, 1, ?, ?, ?)`,
      args: [req.ownerId, ex.barcode, ex.name, ex.brand, ex.category, defaultExpiryDate(ex.category, ex.name), now, now],
    });
  }
  const r = await db.execute({
    sql: 'SELECT * FROM items WHERE user_id = ? AND list = ? ORDER BY category, name',
    args: [req.ownerId, 'fridge'],
  });
  res.json({ items: r.rows.map(rowToItem) });
});

// ---------- recipes ----------
app.get('/api/recipes', requireAuth, attachHousehold, async (req, res) => {
  const r = await db.execute({
    sql: 'SELECT * FROM items WHERE user_id = ?',
    args: [req.ownerId],
  });
  const items = r.rows.map(rowToItem);
  res.json({
    aiAvailable: Boolean(process.env.OPENAI_API_KEY),
    itemCount: items.length,
    itemsHash: itemsHash(items),
    recipes: matchRecipes(items),
  });
});

// Every built-in recipe, scored against what the user has, in cookbook
// order — powers the "Latest Recipes" photo grid.
app.get('/api/recipes/all', requireAuth, attachHousehold, async (req, res) => {
  const r = await db.execute({
    sql: 'SELECT * FROM items WHERE user_id = ?',
    args: [req.ownerId],
  });
  const items = r.rows.map(rowToItem);
  res.json({
    itemCount: items.length,
    itemsHash: itemsHash(items),
    recipes: matchAllRecipes(items),
  });
});

// AI recipe cache: one row per household owner. Best-effort — a cache
// failure must never break the recipes endpoint.
async function saveAiCache(ownerId, hash, recipes) {
  try {
    await db.execute({
      sql: `INSERT INTO ai_recipe_cache (owner_id, items_hash, recipes_json, created_at)
            VALUES (?, ?, ?, ?)
            ON CONFLICT(owner_id) DO UPDATE SET items_hash = excluded.items_hash,
              recipes_json = excluded.recipes_json, created_at = excluded.created_at`,
      args: [ownerId, hash, JSON.stringify(recipes), new Date().toISOString()],
    });
  } catch (err) { /* cache is best-effort */ }
}
const AI_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000; // same items => same ideas for 7 days

// AI recipes: streamed (SSE) so the first suggestion arrives within
// seconds, and cached per fridge-contents hash so a repeat request — or a
// return after switching tabs — is instant with no re-run. If the client
// disconnects mid-generation the server keeps going and caches the result,
// so coming back serves it immediately.
app.post('/api/recipes/ai', requireAuth, requirePremium, attachHousehold, async (req, res) => {
  const wantsStream = (req.headers.accept || '').includes('text/event-stream') || req.query.stream === '1';
  const r = await db.execute({
    sql: 'SELECT * FROM items WHERE user_id = ?',
    args: [req.ownerId],
  });
  const items = r.rows.map(rowToItem);
  const hash = itemsHash(items);

  // Same fridge contents as last time? Serve the cached ideas instantly.
  try {
    const cached = await db.execute({
      sql: 'SELECT * FROM ai_recipe_cache WHERE owner_id = ?',
      args: [req.ownerId],
    });
    const row = cached.rows[0];
    if (row && row.items_hash === hash && (Date.now() - new Date(row.created_at).getTime()) < AI_CACHE_TTL_MS) {
      const recipes = JSON.parse(row.recipes_json);
      if (wantsStream) {
        res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
        res.write(`data: ${JSON.stringify({ cached: true, recipes })}\n\n`);
        res.write(`data: ${JSON.stringify({ done: true, cached: true })}\n\n`);
        return res.end();
      }
      return res.json({ recipes, cached: true });
    }
  } catch (err) { /* cache read failure — fall through to generation */ }

  if (!process.env.OPENAI_API_KEY) {
    return res.status(501).json({ error: 'AI recipes need an OPENAI_API_KEY — the built-in recipes work without one' });
  }

  if (!wantsStream) {
    const out = await streamAiRecipes(items);
    if (!out || !out.recipes.length) {
      return res.status(502).json({ error: 'AI recipes are unavailable right now — try the built-in recipes' });
    }
    if (!out.partial) await saveAiCache(req.ownerId, hash, out.recipes);
    return res.json({ recipes: out.recipes, cached: false, partial: out.partial });
  }

  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
  const send = (obj) => { try { res.write(`data: ${JSON.stringify(obj)}\n\n`); } catch (e) { /* client gone */ } };
  const out = await streamAiRecipes(items, { onRecipe: (recipe) => send({ recipe }) });
  if (!out || !out.recipes.length) {
    send({ error: 'AI recipes are unavailable right now — try the built-in recipes' });
    return res.end();
  }
  if (!out.partial) await saveAiCache(req.ownerId, hash, out.recipes);
  send({ done: true, cached: false, partial: out.partial });
  return res.end();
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
