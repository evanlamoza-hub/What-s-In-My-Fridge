// What's in My Fridge — Premium: plans, trials, family sharing.
// Price: $4.99/month, monthly only, 7-day free trial. Premium features:
// (1) family sharing — one shared fridge for the household, (2) AI recipes.
// Everything else (scan in/out, fridge, pantry, Store Mode, quantities,
// built-in recipes) stays free for everyone.
//
// The founder (Evan) is Premium free forever, via FOUNDER_EMAILS (comma
// separated, defaults to evan.lamoza@gmail.com). Family members he invites
// to his shared fridge get Premium free through his household.
//
// Stripe is NOT wired yet — POST /api/premium/subscribe answers
// "coming_soon" and never charges anything.
const TRIAL_DAYS = 7;
const PREMIUM_PRICE_MONTHLY = 4.99;

const FOUNDER_EMAILS = (process.env.FOUNDER_EMAILS || 'evan.lamoza@gmail.com')
  .split(',')
  .map((s) => s.trim().toLowerCase())
  .filter(Boolean);

function isFounderEmail(email) {
  return FOUNDER_EMAILS.includes(String(email || '').trim().toLowerCase());
}

// A new signup's trial ends 7 days after the given moment.
function trialEndsAt(from = new Date()) {
  return new Date(from.getTime() + TRIAL_DAYS * 24 * 60 * 60 * 1000).toISOString();
}

// Whole days of trial left (0 when there is no trial or it has ended).
function trialDaysLeft(user) {
  if (!user || !user.trial_ends_at) return 0;
  const ms = new Date(user.trial_ends_at).getTime() - Date.now();
  return ms > 0 ? Math.ceil(ms / 86400000) : 0;
}

function hasActivePaidPremium(user) {
  return Boolean(
    user
    && user.plan === 'premium'
    && user.premium_until
    && new Date(user.premium_until).getTime() > Date.now(),
  );
}

// The household owner whose fridge/pantry a user reads and writes.
// An accepted member of a shared fridge acts on the owner's lists;
// everyone else acts on their own.
async function householdOwnerId(db, userId) {
  const r = await db.execute({
    sql: `SELECT owner_id FROM fridge_shares
          WHERE member_id = ? AND status = 'accepted'
          ORDER BY created_at ASC LIMIT 1`,
    args: [userId],
  });
  return r.rows[0] ? Number(r.rows[0].owner_id) : Number(userId);
}

// Premium = founder, or a paid plan still in date, or an active 7-day
// trial, or an accepted member of a household whose owner is Premium.
async function isPremium(db, user) {
  if (!user) return false;
  if (user.plan === 'founder') return true;
  if (hasActivePaidPremium(user)) return true;
  if (trialDaysLeft(user) > 0) return true;
  const r = await db.execute({
    sql: `SELECT u.plan, u.premium_until, u.trial_ends_at
          FROM fridge_shares s JOIN users u ON u.id = s.owner_id
          WHERE s.member_id = ? AND s.status = 'accepted'`,
    args: [user.id],
  });
  return r.rows.some((o) => o.plan === 'founder' || hasActivePaidPremium(o) || trialDaysLeft(o) > 0);
}

// What the client (and /api/me) shows about a user's plan.
async function planInfo(db, user) {
  const premium = await isPremium(db, user);
  return {
    plan: user.plan || 'free',
    isPremium: premium,
    trialActive: trialDaysLeft(user) > 0,
    trialDaysLeft: trialDaysLeft(user),
    trialEndsAt: user.trial_ends_at || null,
    premiumUntil: user.premium_until || null,
  };
}

module.exports = {
  TRIAL_DAYS,
  PREMIUM_PRICE_MONTHLY,
  FOUNDER_EMAILS,
  isFounderEmail,
  trialEndsAt,
  trialDaysLeft,
  hasActivePaidPremium,
  householdOwnerId,
  isPremium,
  planInfo,
};
