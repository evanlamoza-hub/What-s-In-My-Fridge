// What's in My Fridge — barcode lookup via Open Food Facts (free, no key).
// Results are cached in the local `lookups` table so repeat scans never hit
// the network again. If Open Food Facts has no record for a barcode, the
// item is still added with a generic name — the scan-only flow never asks
// the user to type anything.
const { db } = require('./db');

const OFF_URL = 'https://world.openfoodfacts.org/api/v2/product';

// Rough category guess from a product name + OFF categories text.
function guessCategory(name, categoriesText) {
  const hay = `${name || ''} ${(categoriesText || '')}`.toLowerCase();
  const has = (...words) => words.some((w) => hay.includes(w));
  if (has('soda', 'cola', 'coke', 'pepsi', 'juice', 'water', 'energy drink', 'lemonade', 'iced tea', 'coffee drink', 'milkshake', 'beer', 'wine', 'beverages', 'drinks')) return 'Drinks';
  if (has('milk', 'yogurt', 'yoghurt', 'cheese', 'butter', 'cream', 'dairy')) return 'Dairy';
  if (has('apple', 'banana', 'orange', 'lettuce', 'tomato', 'carrot', 'onion', 'potato', 'avocado', 'berries', 'fruit', 'vegetable', 'salad')) return 'Produce';
  if (has('chicken', 'beef', 'pork', 'bacon', 'sausage', 'ham', 'turkey', 'steak', 'meat', 'fish', 'salmon', 'tuna', 'shrimp')) return 'Meat & Fish';
  if (has('bread', 'bagel', 'tortilla', 'pasta', 'rice', 'flour', 'cereal', 'oats', 'granola', 'cracker')) return 'Bakery & Grains';
  if (has('chip', 'cookie', 'biscuit', 'candy', 'chocolate', 'snack', 'popcorn', 'nut', 'pretzel')) return 'Snacks';
  if (has('hummus', 'salsa', 'dip', 'sauce', 'ketchup', 'mayonnaise', 'dressing', 'spread', 'peanut butter', 'jam', 'honey')) return 'Condiments';
  if (has('frozen', 'ice cream')) return 'Frozen';
  if (has('egg')) return 'Dairy';
  return 'Other';
}

async function fetchFromOFF(barcode) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await fetch(`${OFF_URL}/${encodeURIComponent(barcode)}.json`, {
      signal: controller.signal,
      headers: { 'User-Agent': 'WhatsInMyFridge/1.0 (free barcode lookup)' },
    });
    if (!res.ok) return null;
    const data = await res.json();
    if (!data || data.status !== 1 || !data.product) return null;
    const p = data.product;
    const name = p.product_name || p.product_name_en || '';
    if (!name) return null;
    return {
      name: name.trim(),
      brand: (p.brands || '').split(',')[0].trim(),
      image_url: p.image_url || p.image_front_url || '',
      category: guessCategory(name, p.categories || ''),
    };
  } catch (err) {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

// Resolve a barcode to a product: cache first, Open Food Facts second,
// generic fallback last (never fails — scanning must always work).
async function lookupBarcode(barcode) {
  const code = String(barcode || '').trim();
  if (!code) return null;
  const cached = await db.execute({
    sql: 'SELECT * FROM lookups WHERE barcode = ?',
    args: [code],
  });
  if (cached.rows.length) {
    const c = cached.rows[0];
    return { barcode: code, name: c.name, brand: c.brand, image_url: c.image_url, category: c.category, source: 'cache' };
  }
  const found = await fetchFromOFF(code);
  const product = found || {
    name: `Scanned item ${code.slice(-6)}`,
    brand: '',
    image_url: '',
    category: 'Other',
  };
  await db.execute({
    sql: `INSERT OR REPLACE INTO lookups (barcode, name, brand, image_url, category, fetched_at)
          VALUES (?, ?, ?, ?, ?, datetime('now'))`,
    args: [code, product.name, product.brand, product.image_url, product.category],
  });
  return { barcode: code, ...product, source: found ? 'openfoodfacts' : 'fallback' };
}

module.exports = { lookupBarcode, guessCategory };
