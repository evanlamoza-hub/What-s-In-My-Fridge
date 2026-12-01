// What's in My Fridge — recipes from what you actually have.
// $0 by design: matching runs locally against a built-in recipe set — no
// API key needed, ever. If OPENAI_API_KEY is set, an extra AI endpoint can
// invent recipes from the same item list, but the local matcher is the
// default and always works.
//
// Matching: each recipe ingredient has keywords; an ingredient counts as
// "have it" when any scanned item's name contains one of its keywords (or
// vice versa). Salt, pepper, oil and butter are treated as assumed staples
// and labelled as such — everything else must actually be scanned in.

const crypto = require('crypto');

// Stable hash of a fridge/pantry contents list. Used to key the AI-recipe
// cache (server) and the saved-suggestions store (client): same items in
// => same hash => the cached suggestions are served instantly, no re-run.
function itemsHash(items) {
  const parts = (items || [])
    .map((it) => `${String(it.name || '').toLowerCase().trim()}|${String(it.brand || '').toLowerCase().trim()}|${Number(it.quantity) || 1}`)
    .sort();
  return crypto.createHash('sha256').update(parts.join('\n')).digest('hex').slice(0, 16);
}

const STAPLES = [
  { name: 'Salt', keywords: ['salt'] },
  { name: 'Black pepper', keywords: ['pepper'] },
  { name: 'Olive oil', keywords: ['olive oil', 'oil'] },
  { name: 'Butter', keywords: ['butter'] },
];

const RECIPES = [
  {
    id: 'hummus-veggie-plate', name: 'Hummus & Veggie Plate', time: '10 min', serves: 2, image: 'https://images.pexels.com/photos/6541578/pexels-photo-6541578.jpeg?auto=compress&cs=tinysrgb&w=600',
    ingredients: [
      { name: 'Hummus', keywords: ['hummus'] },
      { name: 'Carrots', keywords: ['carrot'] },
      { name: 'Cucumber', keywords: ['cucumber'] },
      { name: 'Pita or bread', keywords: ['pita', 'bread', 'tortilla'] },
    ],
    steps: ['Spoon the hummus into a bowl and drizzle with olive oil.', 'Cut carrots and cucumber into sticks.', 'Serve with torn pita or bread for dipping.'],
  },
  {
    id: 'quesadilla', name: 'Cheesy Quesadilla', time: '15 min', serves: 2, image: 'https://images.unsplash.com/photo-1618040996337-56904b7850b9?w=600&q=80&auto=format&fit=crop',
    ingredients: [
      { name: 'Tortillas', keywords: ['tortilla'] },
      { name: 'Cheese', keywords: ['cheese', 'cheddar', 'mozzarella'] },
      { name: 'Salsa', keywords: ['salsa'] },
    ],
    steps: ['Lay a tortilla in a dry pan over medium heat.', 'Sprinkle cheese over half, spoon on salsa, fold in half.', 'Cook 2–3 minutes per side until golden and melted. Cut into wedges.'],
  },
  {
    id: 'pasta-marinara', name: 'Pasta Marinara', time: '20 min', serves: 4, image: 'https://images.unsplash.com/photo-1473093295043-cdd812d0e601?w=600&q=80&auto=format&fit=crop',
    ingredients: [
      { name: 'Pasta', keywords: ['pasta', 'spaghetti', 'penne', 'macaroni'] },
      { name: 'Tomato sauce', keywords: ['tomato sauce', 'marinara', 'pasta sauce'] },
      { name: 'Parmesan', keywords: ['parmesan'] },
    ],
    steps: ['Boil pasta in salted water until al dente; save a cup of the water.', 'Warm the sauce in a pan, toss in the pasta with a splash of pasta water.', 'Serve with parmesan on top.'],
  },
  {
    id: 'chicken-rice-bowl', name: 'Chicken Rice Bowl', time: '25 min', serves: 2, image: 'https://images.unsplash.com/photo-1512058564366-18510be2db19?w=600&q=80&auto=format&fit=crop',
    ingredients: [
      { name: 'Chicken', keywords: ['chicken'] },
      { name: 'Rice', keywords: ['rice'] },
      { name: 'Soy sauce', keywords: ['soy sauce'] },
    ],
    steps: ['Cook the rice.', 'Slice and pan-fry the chicken until golden and cooked through.', 'Serve chicken over rice with a drizzle of soy sauce.'],
  },
  {
    id: 'fried-rice', name: 'Quick Fried Rice', time: '15 min', serves: 2, image: 'https://images.unsplash.com/photo-1603133872878-684f208fb84b?w=600&q=80&auto=format&fit=crop',
    ingredients: [
      { name: 'Cooked rice', keywords: ['rice'] },
      { name: 'Eggs', keywords: ['egg'] },
      { name: 'Soy sauce', keywords: ['soy sauce'] },
      { name: 'Frozen vegetables', keywords: ['frozen vegetable', 'mixed vegetable', 'peas', 'carrot'] },
    ],
    steps: ['Scramble the eggs in a hot oiled pan, then set aside.', 'Fry the rice and vegetables for 3–4 minutes.', 'Stir the egg back in with soy sauce and serve.'],
  },
  {
    id: 'tuna-sandwich', name: 'Tuna Sandwich', time: '10 min', serves: 1, image: 'https://images.pexels.com/photos/30910213/pexels-photo-30910213.jpeg?auto=compress&cs=tinysrgb&w=600',
    ingredients: [
      { name: 'Canned tuna', keywords: ['tuna'] },
      { name: 'Bread', keywords: ['bread'] },
      { name: 'Mayonnaise', keywords: ['mayonnaise', 'mayo'] },
    ],
    steps: ['Mix the tuna with mayonnaise and a pinch of pepper.', 'Pile onto bread and close the sandwich.', 'Toast it if you like it warm and crisp.'],
  },
  {
    id: 'avocado-toast', name: 'Avocado Toast', time: '10 min', serves: 1, image: 'https://images.unsplash.com/photo-1541519227354-08fa5d50c44d?w=600&q=80&auto=format&fit=crop',
    ingredients: [
      { name: 'Avocado', keywords: ['avocado'] },
      { name: 'Bread', keywords: ['bread'] },
      { name: 'Eggs', keywords: ['egg'] },
    ],
    steps: ['Toast the bread.', 'Mash the avocado on top with salt and pepper.', 'Add a fried or boiled egg and serve.'],
  },
  {
    id: 'yogurt-parfait', name: 'Yogurt Parfait', time: '5 min', serves: 1, image: 'https://images.unsplash.com/photo-1488477181946-6428a0291777?w=600&q=80&auto=format&fit=crop',
    ingredients: [
      { name: 'Yogurt', keywords: ['yogurt', 'yoghurt'] },
      { name: 'Granola', keywords: ['granola'] },
      { name: 'Berries or banana', keywords: ['berr', 'banana', 'strawberr', 'blueberr'] },
    ],
    steps: ['Layer yogurt, granola and fruit in a bowl or glass.', 'Repeat the layers and eat right away so the granola stays crunchy.'],
  },
  {
    id: 'tacos', name: 'Easy Tacos', time: '20 min', serves: 4, image: 'https://images.unsplash.com/photo-1551504734-5ee1c4a1479b?w=600&q=80&auto=format&fit=crop',
    ingredients: [
      { name: 'Ground beef or chicken', keywords: ['ground beef', 'chicken', 'ground turkey'] },
      { name: 'Tortillas', keywords: ['tortilla'] },
      { name: 'Cheese', keywords: ['cheese', 'cheddar'] },
      { name: 'Salsa', keywords: ['salsa'] },
    ],
    steps: ['Brown the meat in a pan, season with salt and pepper.', 'Warm the tortillas.', 'Fill with meat, cheese and salsa.'],
  },
  {
    id: 'grilled-cheese', name: 'Grilled Cheese & Tomato Soup', time: '15 min', serves: 2, image: 'https://images.unsplash.com/photo-1528735602780-2552fd46c7af?w=600&q=80&auto=format&fit=crop',
    ingredients: [
      { name: 'Bread', keywords: ['bread'] },
      { name: 'Cheese', keywords: ['cheese', 'cheddar'] },
      { name: 'Tomato soup', keywords: ['tomato soup'] },
    ],
    steps: ['Butter the outside of two bread slices, cheese in the middle.', 'Grill in a pan until golden on both sides.', 'Serve with hot tomato soup for dipping.'],
  },
  {
    id: 'salmon-veggies', name: 'Pan Salmon & Vegetables', time: '20 min', serves: 2, image: 'https://images.unsplash.com/photo-1467003909585-2f8a72700288?w=600&q=80&auto=format&fit=crop',
    ingredients: [
      { name: 'Salmon', keywords: ['salmon'] },
      { name: 'Broccoli or green beans', keywords: ['broccoli', 'green bean'] },
      { name: 'Lemon', keywords: ['lemon'] },
    ],
    steps: ['Sear the salmon skin-side down for 4 minutes, flip for 2 more.', 'Steam or sauté the vegetables.', 'Serve with lemon squeezed over the top.'],
  },
  {
    id: 'pancakes', name: 'Fluffy Pancakes', time: '20 min', serves: 4, image: 'https://images.unsplash.com/photo-1567620905732-2d1ec7ab7445?w=600&q=80&auto=format&fit=crop',
    ingredients: [
      { name: 'Flour', keywords: ['flour'] },
      { name: 'Eggs', keywords: ['egg'] },
      { name: 'Milk', keywords: ['milk'] },
      { name: 'Maple syrup or honey', keywords: ['syrup', 'honey'] },
    ],
    steps: ['Whisk flour, eggs and milk into a smooth batter.', 'Ladle into a buttered pan; flip when bubbles appear.', 'Stack and pour syrup or honey over the top.'],
  },
  {
    id: 'omelette', name: 'Cheese Omelette', time: '10 min', serves: 1, image: 'https://images.unsplash.com/photo-1510693206972-df098062cb71?w=600&q=80&auto=format&fit=crop',
    ingredients: [
      { name: 'Eggs', keywords: ['egg'] },
      { name: 'Cheese', keywords: ['cheese', 'cheddar'] },
      { name: 'Milk', keywords: ['milk'] },
    ],
    steps: ['Beat the eggs with a splash of milk, salt and pepper.', 'Pour into a buttered pan over medium heat.', 'Add cheese, fold in half when just set, and serve.'],
  },
  {
    id: 'chicken-pasta', name: 'Creamy Chicken Pasta', time: '25 min', serves: 4, image: 'https://images.unsplash.com/photo-1621996346565-e3dbc646d9a9?w=600&q=80&auto=format&fit=crop',
    ingredients: [
      { name: 'Chicken', keywords: ['chicken'] },
      { name: 'Pasta', keywords: ['pasta', 'penne', 'spaghetti'] },
      { name: 'Cream', keywords: ['cream', 'alfredo'] },
      { name: 'Parmesan', keywords: ['parmesan'] },
    ],
    steps: ['Cook the pasta; brown the sliced chicken in the same pan.', 'Pour in the cream and simmer 3 minutes.', 'Toss with pasta and parmesan.'],
  },
  {
    id: 'bean-burrito', name: 'Bean & Cheese Burrito', time: '10 min', serves: 2, image: 'https://images.unsplash.com/photo-1626700051175-6818013e1d4f?w=600&q=80&auto=format&fit=crop',
    ingredients: [
      { name: 'Canned beans', keywords: ['bean', 'refried'] },
      { name: 'Tortillas', keywords: ['tortilla'] },
      { name: 'Cheese', keywords: ['cheese', 'cheddar'] },
      { name: 'Salsa', keywords: ['salsa'] },
    ],
    steps: ['Warm the beans in a pan.', 'Spoon beans, cheese and salsa onto a tortilla.', 'Roll it up tight and toast seam-side down.'],
  },
  {
    id: 'peanut-noodles', name: 'Peanut Noodles', time: '15 min', serves: 2, image: 'https://images.unsplash.com/photo-1585032226651-759b368d7246?w=600&q=80&auto=format&fit=crop',
    ingredients: [
      { name: 'Noodles or spaghetti', keywords: ['noodle', 'spaghetti', 'pasta'] },
      { name: 'Peanut butter', keywords: ['peanut butter'] },
      { name: 'Soy sauce', keywords: ['soy sauce'] },
    ],
    steps: ['Cook the noodles and drain.', 'Whisk peanut butter, soy sauce and a splash of warm water into a sauce.', 'Toss noodles in the sauce and serve.'],
  },
  {
    id: 'baked-potato', name: 'Loaded Baked Potato', time: '10 min', serves: 1, image: 'https://images.pexels.com/photos/34495395/pexels-photo-34495395.jpeg?auto=compress&cs=tinysrgb&w=600',
    ingredients: [
      { name: 'Potato', keywords: ['potato'] },
      { name: 'Cheese', keywords: ['cheese', 'cheddar'] },
      { name: 'Sour cream', keywords: ['sour cream'] },
    ],
    steps: ['Microwave the potato 5–7 minutes until soft.', 'Split it open and fluff the inside.', 'Top with cheese and sour cream.'],
  },
  {
    id: 'cereal-breakfast', name: 'Cereal & Fruit Breakfast', time: '5 min', serves: 1, image: 'https://images.pexels.com/photos/4964552/pexels-photo-4964552.jpeg?auto=compress&cs=tinysrgb&w=600',
    ingredients: [
      { name: 'Cereal', keywords: ['cereal'] },
      { name: 'Milk', keywords: ['milk'] },
      { name: 'Banana', keywords: ['banana'] },
    ],
    steps: ['Pour cereal into a bowl.', 'Add cold milk and sliced banana on top.'],
  },
  {
    id: 'hummus-sandwich', name: 'Hummus Veggie Sandwich', time: '10 min', serves: 1, image: 'https://images.unsplash.com/photo-1509722747041-616f39b57569?w=600&q=80&auto=format&fit=crop',
    ingredients: [
      { name: 'Hummus', keywords: ['hummus'] },
      { name: 'Bread', keywords: ['bread'] },
      { name: 'Cucumber', keywords: ['cucumber'] },
      { name: 'Tomato', keywords: ['tomato'] },
    ],
    steps: ['Spread hummus thickly on both slices of bread.', 'Layer cucumber and tomato slices.', 'Close, cut in half and eat.'],
  },
  {
    id: 'chicken-salad', name: 'Chicken Salad Wrap', time: '15 min', serves: 2, image: 'https://images.unsplash.com/photo-1546069901-ba9599a7e63c?w=600&q=80&auto=format&fit=crop',
    ingredients: [
      { name: 'Chicken', keywords: ['chicken'] },
      { name: 'Mayonnaise', keywords: ['mayonnaise', 'mayo'] },
      { name: 'Tortillas', keywords: ['tortilla'] },
      { name: 'Lettuce', keywords: ['lettuce'] },
    ],
    steps: ['Shred or dice the cooked chicken and mix with mayonnaise.', 'Spoon onto a tortilla with lettuce.', 'Roll up and slice in half.'],
  },
  {
    id: 'veggie-stirfry', name: 'Veggie Stir Fry', time: '15 min', serves: 2, image: 'https://images.pexels.com/photos/27582721/pexels-photo-27582721.jpeg?auto=compress&cs=tinysrgb&w=600',
    ingredients: [
      { name: 'Mixed vegetables', keywords: ['broccoli', 'carrot', 'pepper', 'green bean', 'mixed vegetable', 'stir fry'] },
      { name: 'Soy sauce', keywords: ['soy sauce'] },
      { name: 'Rice or noodles', keywords: ['rice', 'noodle'] },
    ],
    steps: ['Stir-fry the vegetables in hot oil for 4–5 minutes.', 'Add soy sauce and toss.', 'Serve over rice or noodles.'],
  },
  {
    id: 'oatmeal-bowl', name: 'Warm Oatmeal Bowl', time: '10 min', serves: 1, image: 'https://images.pexels.com/photos/4725747/pexels-photo-4725747.jpeg?auto=compress&cs=tinysrgb&w=600',
    ingredients: [
      { name: 'Oats', keywords: ['oat', 'oatmeal'] },
      { name: 'Milk', keywords: ['milk'] },
      { name: 'Honey', keywords: ['honey'] },
      { name: 'Banana', keywords: ['banana'] },
    ],
    steps: ['Simmer oats in milk for 5 minutes, stirring.', 'Pour into a bowl and top with banana slices.', 'Drizzle with honey.'],
  },
  {
    id: 'pizza-toast', name: 'Pizza Toast', time: '10 min', serves: 2, image: 'https://images.unsplash.com/photo-1565299624946-b28f40a0ae38?w=600&q=80&auto=format&fit=crop',
    ingredients: [
      { name: 'Bread', keywords: ['bread'] },
      { name: 'Tomato sauce', keywords: ['tomato sauce', 'marinara', 'pasta sauce'] },
      { name: 'Mozzarella', keywords: ['mozzarella', 'cheese'] },
    ],
    steps: ['Spread sauce on bread slices.', 'Top with mozzarella.', 'Broil 3–4 minutes until bubbly.'],
  },
  {
    id: 'chili', name: 'Quick Bean Chili', time: '25 min', serves: 4, image: 'https://images.pexels.com/photos/15881322/pexels-photo-15881322.jpeg?auto=compress&cs=tinysrgb&w=600',
    ingredients: [
      { name: 'Canned beans', keywords: ['bean'] },
      { name: 'Tomato sauce', keywords: ['tomato sauce', 'diced tomato', 'crushed tomato'] },
      { name: 'Onion', keywords: ['onion'] },
      { name: 'Cheese', keywords: ['cheese', 'cheddar'] },
    ],
    steps: ['Sauté the onion until soft.', 'Add beans and tomato sauce; simmer 15 minutes.', 'Serve topped with cheese.'],
  },
];

function itemHaystack(items) {
  return (items || []).map((it) => `${it.name || ''} ${it.brand || ''}`.toLowerCase());
}

function ingredientMatched(ingredient, haystack) {
  return ingredient.keywords.some((kw) => {
    const k = kw.toLowerCase();
    return haystack.some((h) => h.includes(k) || k.includes(h.trim().split(' ').slice(-1)[0]));
  });
}

// Score every recipe against the user's scanned items. Only recipes with at
// least 60% of their (non-staple) ingredients on hand are suggested.
function scoreRecipes(items) {
  const haystack = itemHaystack(items);
  return RECIPES.map((r) => {
    const evaluated = r.ingredients.map((ing) => ({
      name: ing.name,
      have: ingredientMatched(ing, haystack),
    }));
    const total = evaluated.length;
    const have = evaluated.filter((i) => i.have).length;
    const coverage = total ? have / total : 0;
    return {
      id: r.id,
      name: r.name,
      time: r.time,
      serves: r.serves,
      image: r.image,
      steps: r.steps,
      ingredients: evaluated,
      missing: evaluated.filter((i) => !i.have).map((i) => i.name),
      coverage,
      ready: coverage === 1,
    };
  });
}

function matchRecipes(items, limit = 8) {
  return scoreRecipes(items)
    .filter((r) => r.coverage >= 0.6)
    .sort((a, b) => b.coverage - a.coverage || a.missing.length - b.missing.length)
    .slice(0, limit);
}

// Every built-in recipe, scored against what the user has, in cookbook
// order. Powers the "Latest Recipes" photo grid — the same matching data,
// no threshold, so the grid never hides a recipe.
function matchAllRecipes(items) {
  return scoreRecipes(items);
}

// Optional AI recipes — only when OPENAI_API_KEY is set. Never required.
//
// Speed notes (this used to take ~a minute end-to-end):
// - The model is gpt-4o-mini — already the fastest chat model on the
//   standard OpenAI API, so there is no faster model to switch to in this
//   setup. The wait was the non-streamed round trip: the user stared at a
//   spinner until the whole JSON arrived, on top of a cold-start wake-up
//   of the free-tier host. The fix is streaming + caching, not a new model.
// - streamAiRecipes streams the response (SSE) and calls onRecipe for each
//   recipe object the moment it is complete, so the first suggestion shows
//   within seconds. max_tokens bounds the output so the stream stays short.
// - OPENAI_BASE_URL is overridable (default api.openai.com) so the
//   streaming path can be tested locally against a mock.
const OPENAI_BASE_URL = (process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1').replace(/\/$/, '');
const AI_IDLE_TIMEOUT_MS = 20000; // abort if no token arrives for this long
const AI_TOTAL_TIMEOUT_MS = 90000;

// Pull every complete {"name":...,"ingredients":[...],"steps":[...]} object
// out of a partially-received {"recipes":[...]} JSON string. Brace-matched
// and string-aware, so a half-received object is never emitted. Re-scans
// from the start each call — the payload is ~2KB, so this is trivial.
function extractRecipesFromPartialJson(text) {
  const out = [];
  const keyIdx = text.indexOf('"recipes"');
  if (keyIdx === -1) return out;
  const arrStart = text.indexOf('[', keyIdx);
  if (arrStart === -1) return out;
  let i = arrStart + 1;
  let depth = 0;
  let inStr = false;
  let esc = false;
  let start = -1;
  while (i < text.length) {
    const ch = text[i];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === '"') inStr = false;
    } else if (ch === '"') {
      inStr = true;
    } else if (ch === '{') {
      if (depth === 0) start = i;
      depth++;
    } else if (ch === '}') {
      depth--;
      if (depth === 0 && start !== -1) {
        try {
          const obj = JSON.parse(text.slice(start, i + 1));
          if (obj && typeof obj.name === 'string' && Array.isArray(obj.steps)) out.push(obj);
        } catch (e) { /* malformed — skip */ }
        start = -1;
      }
    } else if (ch === ']' && depth === 0) {
      break;
    }
    i++;
  }
  return out;
}

function normaliseAiRecipe(r) {
  return {
    name: String(r.name || 'Recipe idea'),
    time: String(r.time || ''),
    serves: Number(r.serves) || 2,
    ingredients: Array.isArray(r.ingredients) ? r.ingredients.map(String) : [],
    steps: Array.isArray(r.steps) ? r.steps.map(String) : [],
  };
}

// Stream AI recipes from OpenAI, emitting each recipe via onRecipe as soon
// as its JSON object is complete. Resolves to { recipes, partial } —
// partial is true when the stream broke after at least one recipe arrived,
// so the caller can still show what came through instead of a bare error.
async function streamAiRecipes(items, { onRecipe } = {}) {
  const key = process.env.OPENAI_API_KEY;
  if (!key) return null;
  const list = items.map((i) => `${i.name} (x${i.quantity})`).join(', ');
  const controller = new AbortController();
  const totalTimer = setTimeout(() => controller.abort(), AI_TOTAL_TIMEOUT_MS);
  let idleTimer = null;
  const pokeIdle = () => {
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => controller.abort(), AI_IDLE_TIMEOUT_MS);
  };
  pokeIdle();
  const recipes = [];
  let emitted = 0;
  let buf = '';
  const emitNew = () => {
    const all = extractRecipesFromPartialJson(buf);
    for (let i = emitted; i < all.length; i++) {
      const r = normaliseAiRecipe(all[i]);
      recipes.push(r);
      if (onRecipe) { try { onRecipe(r); } catch (e) { /* ignore */ } }
    }
    emitted = all.length;
  };
  try {
    const res = await fetch(`${OPENAI_BASE_URL}/chat/completions`, {
      method: 'POST',
      signal: controller.signal,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
      body: JSON.stringify({
        model: process.env.OPENAI_RECIPE_MODEL || 'gpt-4o-mini',
        temperature: 0.7,
        max_tokens: 1500,
        stream: true,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: 'You are a helpful home cook. Suggest recipes that use ONLY the ingredients the user already has, plus salt, pepper, oil and butter. Reply as JSON: {"recipes":[{"name":string,"time":string,"serves":number,"ingredients":[string],"steps":[string]}]}. Max 5 recipes.' },
          { role: 'user', content: `What I have in my fridge and pantry: ${list || 'nothing yet'}.` },
        ],
      }),
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      const err = new Error(`AI recipes unavailable (HTTP ${res.status})`);
      err.status = res.status;
      err.detail = detail.slice(0, 200);
      throw err;
    }
    const contentType = res.headers.get('content-type') || '';
    if (contentType.includes('application/json')) {
      // Non-streaming fallback (gateway stripped SSE): parse the whole body.
      const data = await res.json().catch(() => null);
      const parsed = JSON.parse(data?.choices?.[0]?.message?.content || '{}');
      (parsed.recipes || []).slice(0, 5).forEach((r) => {
        const norm = normaliseAiRecipe(r);
        recipes.push(norm);
        if (onRecipe) { try { onRecipe(norm); } catch (e) { /* ignore */ } }
      });
      return { recipes, partial: false };
    }
    // SSE stream: accumulate delta content, emit complete recipes as they land.
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let sseBuf = '';
    let streamError = null;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        pokeIdle();
        sseBuf += decoder.decode(value, { stream: true });
        let nl;
        while ((nl = sseBuf.indexOf('\n')) !== -1) {
          const line = sseBuf.slice(0, nl).trim();
          sseBuf = sseBuf.slice(nl + 1);
          if (!line.startsWith('data:')) continue;
          const payload = line.slice(5).trim();
          if (!payload || payload === '[DONE]') continue;
          try {
            const evt = JSON.parse(payload);
            const delta = evt.choices?.[0]?.delta?.content || '';
            if (delta) { buf += delta; emitNew(); }
          } catch (e) { /* ignore a malformed SSE line */ }
        }
      }
    } catch (err) {
      streamError = err;
    }
    // Anything left over in the buffer after the stream ends.
    emitNew();
    if (streamError && recipes.length === 0) throw streamError;
    return { recipes, partial: Boolean(streamError) };
  } catch (err) {
    if (recipes.length) return { recipes, partial: true };
    return null;
  } finally {
    clearTimeout(totalTimer);
    clearTimeout(idleTimer);
  }
}

// Non-streaming wrapper (kept for back-compat): full list or null.
async function aiRecipes(items) {
  const out = await streamAiRecipes(items);
  return out ? out.recipes : null;
}

module.exports = { RECIPES, STAPLES, itemsHash, matchRecipes, matchAllRecipes, aiRecipes, streamAiRecipes, extractRecipesFromPartialJson };
