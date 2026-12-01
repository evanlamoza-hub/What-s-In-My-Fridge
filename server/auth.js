// What's in My Fridge — auth helpers.
// Free email + password accounts. Passwords are bcrypt-hashed; sessions are
// random tokens stored in the DB (30-day expiry), sent as an httpOnly cookie.
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const { db } = require('./db');

const SESSION_DAYS = 30;
const COOKIE_NAME = 'wimf_session';

function hashPassword(password) {
  return bcrypt.hash(password, 10);
}

function checkPassword(password, hash) {
  return bcrypt.compare(password, hash);
}

function isValidEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email || ''));
}

async function createSession(userId) {
  const token = crypto.randomBytes(32).toString('hex');
  const expires = new Date(Date.now() + SESSION_DAYS * 24 * 60 * 60 * 1000).toISOString();
  await db.execute({
    sql: 'INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)',
    args: [token, userId, expires],
  });
  return token;
}

async function destroySession(token) {
  if (!token) return;
  await db.execute({ sql: 'DELETE FROM sessions WHERE token = ?', args: [token] });
}

async function userFromToken(token) {
  if (!token) return null;
  const r = await db.execute({
    sql: `SELECT u.id, u.email, u.username, u.avatar_data_url, u.created_at, u.plan, u.trial_ends_at,
                 u.premium_until, u.stripe_customer_id
          FROM sessions s
          JOIN users u ON u.id = s.user_id
          WHERE s.token = ? AND s.expires_at > datetime('now')`,
    args: [token],
  });
  return r.rows[0] || null;
}

function sessionCookieOptions() {
  return {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: SESSION_DAYS * 24 * 60 * 60 * 1000,
  };
}

// Express middleware: attaches req.user (or null) from the session cookie.
async function attachUser(req, res, next) {
  try {
    req.user = await userFromToken(req.cookies && req.cookies[COOKIE_NAME]);
  } catch (err) {
    req.user = null;
  }
  next();
}

function requireAuth(req, res, next) {
  if (!req.user) return res.status(401).json({ error: 'Sign in required' });
  next();
}

module.exports = {
  COOKIE_NAME,
  hashPassword,
  checkPassword,
  isValidEmail,
  createSession,
  destroySession,
  userFromToken,
  sessionCookieOptions,
  attachUser,
  requireAuth,
};
