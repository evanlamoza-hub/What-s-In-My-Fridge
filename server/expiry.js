// What's in My Fridge — expiry dates.
// When an item is scanned in, it gets an expiry date AUTOMATICALLY — no
// typing, keeping the scan-only rule (the barcode pulls the name, the
// shelf life comes from this table). Open Food Facts gives us a category
// (mapped in server/lookup.js); the category picks a conservative default
// fridge/pantry shelf life, and name keywords refine it (milk goes off
// faster than butter, hummus faster than jam, and so on).
// Dates are plain 'YYYY-MM-DD' strings (UTC) — the client compares them
// against the local day, so there is no timezone drift.

const DAYS = {
  // Category defaults (conservative, once opened / in the fridge).
  Drinks: 60,
  Dairy: 10,
  Produce: 7,
  'Meat & Fish': 3,
  'Bakery & Grains': 14,
  Snacks: 60,
  Condiments: 90,
  Frozen: 180,
  Other: 30,
};

// Name keywords beat the category default. First match wins — keep the
// most specific words first inside each list.
const KEYWORD_DAYS = [
  // Dairy / eggs
  [/egg/, 21],
  [/milk/, 7],
  [/yogurt|yoghurt/, 14],
  [/cheese/, 21],
  [/(?<!peanut |almond )butter/, 30],
  [/(?<!ice )cream(?! soda)/, 7],
  // Produce
  [/lettuce|spinach|kale|greens|herb|basil|cilantro|parsley/, 5],
  [/berr|strawberr|raspberr|blueberr/, 4],
  [/avocado/, 4],
  [/banana/, 5],
  [/apple/, 21],
  [/carrot/, 14],
  [/onion|potato|garlic/, 30],
  [/mushroom/, 5],
  // Meat & fish
  [/fish|salmon|tuna|shrimp|seafood|cod|tilapia/, 2],
  [/ground beef|ground turkey|mince/, 2],
  [/bacon/, 7],
  [/sausage|ham|deli|salami|pepperoni/, 7],
  [/chicken|turkey breast|steak|pork chop/, 4],
  // Bakery & dry grains
  [/bread|bagel|bun|roll/, 5],
  [/tortilla|wrap/, 14],
  [/pasta(?! sauce)|spaghetti|macaroni|noodle/, 365],
  [/rice/, 365],
  [/flour|cereal|oats|oatmeal|granola/, 180],
  [/cracker|pretzel/, 120],
  // Snacks
  [/chip|crisp/, 30],
  [/cookie|biscuit/, 30],
  [/chocolate/, 180],
  [/\bnuts?\b|almond|peanut(?! butter)/, 90],
  [/popcorn/, 60],
  [/candy/, 180],
  // Condiments & spreads
  [/hummus/, 7],
  [/salsa/, 14],
  [/mayonnaise|mayo/, 60],
  [/ketchup/, 180],
  [/dressing/, 60],
  [/jam|jelly|marmalade/, 180],
  [/honey/, 365],
  [/peanut butter/, 180],
  [/pasta sauce|tomato sauce|marinara/, 30],
  [/soy sauce|hot sauce/, 365],
  [/sauce/, 30],
  // Drinks
  [/water/, 365],
  [/soda|cola|coke|pepsi|lemonade|iced tea/, 60],
  [/juice/, 14],
  [/beer/, 90],
  [/wine/, 365],
  [/energy drink/, 180],
  // Frozen
  [/ice cream/, 90],
  [/frozen/, 180],
];

function addDays(date, days) {
  const d = new Date(date.getTime());
  d.setUTCDate(d.getUTCDate() + days);
  return d;
}

function toDateString(date) {
  return date.toISOString().slice(0, 10);
}

// The expiry date an item scanned in today should get. `from` defaults to
// now; pass a Date to test. Returns 'YYYY-MM-DD'.
function defaultExpiryDate(category, name, from = new Date()) {
  const hay = String(name || '').toLowerCase();
  for (const [re, days] of KEYWORD_DAYS) {
    if (re.test(hay)) return toDateString(addDays(from, days));
  }
  const days = DAYS[category] ?? DAYS.Other;
  return toDateString(addDays(from, days));
}

function isValidDateString(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

module.exports = { defaultExpiryDate, isValidDateString, DAYS, KEYWORD_DAYS };
