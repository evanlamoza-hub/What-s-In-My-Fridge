// What's in My Fridge — front end.
// Scan-only: barcodes pull the product name automatically (Open Food Facts
// via the server). Camera scanning uses ZXing from a CDN; the Bluetooth
// scanner path uses the keyboard-wedge "listening" mode — no camera needed.
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];

const api = {
  async call(path, opts = {}) {
    const res = await fetch(path, {
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      ...opts,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error(data.error || `Request failed (${res.status})`);
      err.status = res.status;
      err.upgrade = Boolean(data.upgrade);
      throw err;
    }
    return data;
  },
  me: () => api.call('/api/me'),
  signup: (email, password) => api.call('/api/auth/signup', { method: 'POST', body: JSON.stringify({ email, password }) }),
  signin: (email, password) => api.call('/api/auth/signin', { method: 'POST', body: JSON.stringify({ email, password }) }),
  signout: () => api.call('/api/auth/signout', { method: 'POST' }),
  items: (list) => api.call(`/api/items?list=${list}`),
  scan: (barcode, list, mode) => api.call('/api/scan', { method: 'POST', body: JSON.stringify({ barcode, list, mode }) }),
  setQty: (id, quantity) => api.call(`/api/items/${id}/quantity`, { method: 'POST', body: JSON.stringify({ quantity }) }),
  remove: (id) => api.call(`/api/items/${id}`, { method: 'DELETE' }),
  storeCheck: (barcode) => api.call(`/api/store-check/${encodeURIComponent(barcode)}`),
  recipes: () => api.call('/api/recipes'),
  aiRecipes: () => api.call('/api/recipes/ai', { method: 'POST' }),
  seed: () => api.call('/api/demo-seed', { method: 'POST' }),
  subscribe: () => api.call('/api/premium/subscribe', { method: 'POST' }),
  shareInvite: (email) => api.call('/api/share/invite', { method: 'POST', body: JSON.stringify({ email }) }),
  shareAccept: (shareId) => api.call('/api/share/accept', { method: 'POST', body: JSON.stringify({ shareId }) }),
  shareList: () => api.call('/api/share/list'),
};

// ---------- beeps (WebAudio, unlocked on first tap) ----------
let audioCtx = null;
function unlockAudio() {
  try {
    if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === 'suspended') audioCtx.resume();
  } catch (e) { /* audio unavailable — scanning still works */ }
}
function beep(freq = 880, ms = 90) {
  try {
    unlockAudio();
    const t = audioCtx.currentTime;
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = 'sine';
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(0.25, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + ms / 1000);
    osc.connect(gain).connect(audioCtx.destination);
    osc.start(t);
    osc.stop(t + ms / 1000);
  } catch (e) { /* ignore */ }
  if (navigator.vibrate) navigator.vibrate(30);
}
const beepIn = () => beep(880, 90);   // bright — item went in
const beepOut = () => beep(440, 140); // lower — item came out

// ---------- toast ----------
let toastTimer = null;
function toast(msg) {
  const el = $('#toast');
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, 2600);
}

// ---------- state ----------
const state = {
  user: null,
  tab: 'fridge',
  scanList: 'fridge',
  scanMode: 'in',
  authMode: 'signup',
  listening: false,
  items: { fridge: [], pantry: [] },
};

const CATEGORY_ICON = {
  Drinks: '🥤', Dairy: '🥛', Produce: '🥕', 'Meat & Fish': '🥩',
  'Bakery & Grains': '🍞', Snacks: '🍿', Condiments: '🫙', Frozen: '🧊', Other: '📦',
};

function addedLabel(iso) {
  const d = new Date(iso);
  const today = new Date();
  const sameDay = (a, b) => a.toDateString() === b.toDateString();
  if (sameDay(d, today)) return 'Added today';
  const y = new Date(today); y.setDate(y.getDate() - 1);
  if (sameDay(d, y)) return 'Added yesterday';
  return 'Added ' + d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

// ---------- screens / tabs ----------
function showScreen(name) {
  $$('.screen').forEach((s) => { s.hidden = true; });
  const map = { fridge: 'fridgeScreen', pantry: 'pantryScreen', scan: 'scanScreen', store: 'storeScreen', recipes: 'recipesScreen', premium: 'premiumScreen' };
  const el = document.getElementById(map[name] || 'fridgeScreen');
  if (el) el.hidden = false;
  $$('#bottomNav button').forEach((b) => b.classList.toggle('active', b.dataset.tab === name));
  state.tab = name;
  if (name !== 'scan') stopCamera('scan');
  if (name !== 'store') stopCamera('store');
  if (name === 'fridge') loadList('fridge');
  if (name === 'pantry') loadList('pantry');
  if (name === 'recipes') loadRecipes();
  if (name === 'premium') loadPremium();
}

$$('#bottomNav button').forEach((b) => b.addEventListener('click', () => showScreen(b.dataset.tab)));
$$('[data-goto]').forEach((b) => b.addEventListener('click', () => showScreen(b.dataset.goto)));

// ---------- auth ----------
function showAuth() {
  $('#authScreen').hidden = false;
  $('#bottomNav').hidden = true;
  $$('.screen').forEach((s) => { if (s.id !== 'authScreen') s.hidden = true; });
}
function showApp() {
  $('#authScreen').hidden = true;
  $('#bottomNav').hidden = false;
  showScreen('fridge');
}

$('#authToggle').addEventListener('click', () => {
  state.authMode = state.authMode === 'signup' ? 'signin' : 'signup';
  $('#authTitle').textContent = state.authMode === 'signup' ? 'Create your free account' : 'Welcome back';
  $('#authSubmit').textContent = state.authMode === 'signup' ? 'Create account' : 'Sign in';
  $('#authToggle').textContent = state.authMode === 'signup' ? 'Already have an account? Sign in' : 'No account yet? Create one';
  $('#authError').hidden = true;
});

$('#authForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const email = $('#authEmail').value.trim();
  const password = $('#authPassword').value;
  const errEl = $('#authError');
  errEl.hidden = true;
  try {
    const fn = state.authMode === 'signup' ? api.signup : api.signin;
    const { user } = await fn(email, password);
    state.user = user;
    toast(state.authMode === 'signup' ? 'Account created — welcome!' : 'Signed in');
    showApp();
  } catch (err) {
    errEl.textContent = err.message;
    errEl.hidden = false;
  }
});

$('#menuBtn').addEventListener('click', async () => {
  if (!state.user) return;
  if (confirm(`Signed in as ${state.user.email}.\n\nSign out?`)) {
    await api.signout().catch(() => {});
    state.user = null;
    stopListening();
    showAuth();
  }
});

// ---------- item lists ----------
function itemRow(item, list) {
  const row = document.createElement('div');
  row.className = 'item-row';
  const thumb = item.imageUrl
    ? `<img src="${item.imageUrl}" alt="" loading="lazy">`
    : (CATEGORY_ICON[item.category] || '📦');
  row.innerHTML = `
    <div class="item-thumb">${thumb}</div>
    <div class="item-info">
      <div class="item-name"></div>
      <div class="item-sub"></div>
    </div>
    <button class="qty-badge" title="Tap to change quantity">×${item.quantity}</button>
    <button class="trash-btn" title="Remove" aria-label="Remove item">🗑️</button>`;
  row.querySelector('.item-name').textContent = item.name;
  row.querySelector('.item-sub').textContent = `${item.brand ? item.brand + ' · ' : ''}${addedLabel(item.addedAt)}`;

  const qtyBtn = row.querySelector('.qty-badge');
  qtyBtn.addEventListener('click', () => openQtyEditor(row, item, list));

  row.querySelector('.trash-btn').addEventListener('click', async () => {
    await api.remove(item.id).catch(() => {});
    loadList(list);
    toast(`${item.name} removed`);
  });
  return row;
}

function openQtyEditor(row, item, list) {
  const qtyBtn = row.querySelector('.qty-badge');
  const editor = document.createElement('div');
  editor.className = 'qty-editor';
  editor.innerHTML = `
    <button class="step" data-d="-1">−</button>
    <input type="number" min="0" max="999" value="${item.quantity}" inputmode="numeric" aria-label="Quantity">
    <button class="step" data-d="1">+</button>
    <button class="ok" title="Save">✓</button>
    <button class="cancel" title="Cancel">✕</button>`;
  const input = editor.querySelector('input');
  const okBtn = editor.querySelector('.ok');
  const syncZero = () => okBtn.classList.toggle('zero', Number(input.value) === 0);
  editor.querySelectorAll('.step').forEach((b) => b.addEventListener('click', () => {
    input.value = Math.max(0, Math.min(999, Number(input.value || 0) + Number(b.dataset.d)));
    syncZero();
  }));
  input.addEventListener('input', syncZero);
  editor.querySelector('.cancel').addEventListener('click', () => loadList(list));
  okBtn.addEventListener('click', async () => {
    const q = Math.max(0, Math.min(999, Math.floor(Number(input.value) || 0)));
    const res = await api.setQty(item.id, q).catch((err) => { toast(err.message); return null; });
    if (!res) return;
    toast(q === 0 ? `${item.name} removed` : `${item.name} ×${q}`);
    loadList(list);
  });
  qtyBtn.replaceWith(editor);
  input.focus();
  input.select();
  syncZero();
}

async function loadList(list) {
  try {
    const { items } = await api.items(list);
    state.items[list] = items;
    const listEl = list === 'fridge' ? $('#fridgeList') : $('#pantryList');
    const emptyEl = list === 'fridge' ? $('#fridgeEmpty') : $('#pantryEmpty');
    const countEl = list === 'fridge' ? $('#fridgeCount') : $('#pantryCount');
    const total = items.reduce((n, i) => n + i.quantity, 0);
    countEl.textContent = `${total} item${total === 1 ? '' : 's'}`;
    listEl.innerHTML = '';
    emptyEl.hidden = items.length > 0;
    const byCat = {};
    items.forEach((it) => { (byCat[it.category] ||= []).push(it); });
    Object.keys(byCat).sort().forEach((cat) => {
      const label = document.createElement('div');
      label.className = 'category-label';
      label.textContent = cat;
      listEl.appendChild(label);
      byCat[cat].forEach((it) => listEl.appendChild(itemRow(it, list)));
    });
  } catch (err) {
    toast(err.message);
  }
}

$('#seedBtn').addEventListener('click', async () => {
  await api.seed().catch((err) => toast(err.message));
  loadList('fridge');
  toast('Example items added');
});

// ---------- scan tab controls ----------
$('#listSeg').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  state.scanList = b.dataset.list;
  $$('#listSeg button').forEach((x) => x.classList.toggle('active', x === b));
});
$('#modeSeg').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  state.scanMode = b.dataset.mode;
  $$('#modeSeg button').forEach((x) => x.classList.toggle('active', x === b));
});

// ---------- camera scanning (ZXing, fast grocery decode) ----------
let zxing = null;
let scanControls = null;
let storeControls = null;
let lastCodeAt = {};

async function loadZxing() {
  if (zxing) return zxing;
  try {
    zxing = await import('@zxing/browser');
    return zxing;
  } catch (err) {
    toast('Scanner library needs internet to load — check connection and retry');
    throw err;
  }
}

function makeReader() {
  const { BrowserMultiFormatReader, BarcodeFormat, DecodeHintType } = zxing;
  const hints = new Map();
  hints.set(DecodeHintType.POSSIBLE_FORMATS, [
    BarcodeFormat.UPC_A, BarcodeFormat.UPC_E, BarcodeFormat.EAN_13,
    BarcodeFormat.EAN_8, BarcodeFormat.CODE_128, BarcodeFormat.CODE_39,
    BarcodeFormat.ITF,
  ]);
  hints.set(DecodeHintType.TRY_HARDER, false);
  const reader = new BrowserMultiFormatReader(hints);
  // Fast decode: short pause between attempts (default is 500ms).
  try { reader.timeBetweenDecodingAttempts = 80; } catch (e) { /* older build */ }
  return reader;
}

async function startCamera(kind) {
  unlockAudio();
  await loadZxing();
  const isStore = kind === 'store';
  const video = isStore ? $('#storeVideo') : $('#cameraVideo');
  const placeholder = isStore ? $('#storePlaceholder') : $('#cameraPlaceholder');
  const btn = isStore ? $('#storeCameraBtn') : $('#cameraBtn');
  const statusEl = isStore ? null : $('#cameraStatus');
  const reader = makeReader();
  const controls = await reader.decodeFromConstraints(
    { video: { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 720 } } },
    video,
    (result, err) => {
      if (!result) return;
      const code = result.getText();
      const now = Date.now();
      if (lastCodeAt[code] && now - lastCodeAt[code] < 2000) return; // ignore rapid re-reads
      lastCodeAt[code] = now;
      if (isStore) handleStoreScan(code);
      else handleCameraScan(code);
    },
  );
  if (isStore) storeControls = controls; else scanControls = controls;
  video.classList.add('live');
  placeholder.hidden = true;
  btn.textContent = 'Stop camera';
  if (statusEl) statusEl.textContent = 'Scanning… point at a barcode';
}

function stopCamera(kind) {
  const isStore = kind === 'store';
  const controls = isStore ? storeControls : scanControls;
  if (controls) { try { controls.stop(); } catch (e) { /* ignore */ } }
  if (isStore) storeControls = null; else scanControls = null;
  const video = isStore ? $('#storeVideo') : $('#cameraVideo');
  const placeholder = isStore ? $('#storePlaceholder') : $('#cameraPlaceholder');
  const btn = isStore ? $('#storeCameraBtn') : $('#cameraBtn');
  video.classList.remove('live');
  placeholder.hidden = false;
  btn.textContent = 'Start camera';
  const statusEl = isStore ? null : $('#cameraStatus');
  if (statusEl) statusEl.textContent = 'Point the camera at a barcode — the name is pulled automatically. No typing.';
}

$('#cameraBtn').addEventListener('click', async () => {
  if (scanControls) { stopCamera('scan'); return; }
  try { await startCamera('scan'); } catch (err) { /* toast already shown */ }
});
$('#storeCameraBtn').addEventListener('click', async () => {
  if (storeControls) { stopCamera('store'); return; }
  try { await startCamera('store'); } catch (err) { /* toast already shown */ }
});

async function handleCameraScan(code) {
  try {
    const res = await api.scan(code, state.scanList, state.scanMode);
    if (res.action === 'not-found') {
      toast(`${res.product.name} isn't in your ${state.scanList}`);
      beepOut();
      return;
    }
    if (res.action === 'added' || res.action === 'increased') {
      beepIn();
      toast(`${res.product.name} → in your ${state.scanList} (×${res.item ? res.item.quantity : 1})`);
    } else {
      beepOut();
      toast(res.item ? `${res.product.name} → ×${res.item.quantity} left` : `${res.product.name} out of your ${state.scanList}`);
    }
    loadList(state.scanList);
  } catch (err) {
    toast(err.message);
  }
}

async function handleStoreScan(code) {
  try {
    const res = await api.storeCheck(code);
    const el = $('#storeResult');
    el.hidden = false;
    if (res.have.length) {
      const places = res.have.map((i) => `${i.list === 'fridge' ? 'fridge' : 'pantry'} (×${i.quantity})`).join(' and ');
      el.className = 'store-result have';
      el.innerHTML = `<div class="big">✅ You have it!</div><p><strong></strong> — in your ${places}.</p><p class="muted">No need to buy it.</p>`;
      el.querySelector('strong').textContent = res.product.name;
      beepIn();
    } else {
      el.className = 'store-result miss';
      el.innerHTML = `<div class="big">🛒 Not in your fridge or pantry</div><p><strong></strong></p><p class="muted">Safe to buy — it will be waiting in Store Mode history next time.</p>`;
      el.querySelector('strong').textContent = res.product.name;
      beepOut();
    }
  } catch (err) {
    toast(err.message);
  }
}

// ---------- Bluetooth scanner listening mode (keyboard wedge) ----------
let wakeLock = null;
let listenBuffer = '';
let listenBufferAt = 0;

async function startListening() {
  unlockAudio();
  state.listening = true;
  $('#listenBtn').textContent = '■ Stop listening';
  const st = $('#listenState');
  st.textContent = 'Listening… swipe items past the scanner';
  st.classList.add('on');
  try {
    if (navigator.wakeLock) wakeLock = await navigator.wakeLock.request('screen');
  } catch (e) { /* wake lock unsupported — listening still works */ }
  document.addEventListener('keydown', onListenKey, true);
  toast('Listening — phone can stay by the fridge');
}

function stopListening() {
  state.listening = false;
  $('#listenBtn').textContent = '▶ Start listening';
  const st = $('#listenState');
  st.textContent = 'Not listening';
  st.classList.remove('on');
  document.removeEventListener('keydown', onListenKey, true);
  if (wakeLock) { wakeLock.release().catch(() => {}); wakeLock = null; }
}

$('#listenBtn').addEventListener('click', () => {
  if (state.listening) stopListening();
  else startListening();
});

function onListenKey(e) {
  if (!state.listening) return;
  const tag = (e.target && e.target.tagName) || '';
  if (['INPUT', 'TEXTAREA', 'SELECT'].includes(tag)) return; // never hijack real typing
  const now = Date.now();
  if (now - listenBufferAt > 1000) listenBuffer = ''; // stale buffer
  listenBufferAt = now;
  if (e.key === 'Enter') {
    const code = listenBuffer.trim();
    listenBuffer = '';
    if (code.length >= 6) {
      e.preventDefault();
      handleListenScan(code);
    }
    return;
  }
  if (e.key.length === 1) {
    listenBuffer += e.key;
    e.preventDefault();
  }
}

async function handleListenScan(code) {
  try {
    const res = await api.scan(code, state.scanList, 'toggle');
    const el = $('#lastScan');
    el.hidden = false;
    if (res.action === 'added' || res.action === 'increased') {
      beepIn();
      el.textContent = `✓ ${res.product.name} — in your ${state.scanList}`;
    } else if (res.action === 'not-found') {
      beepOut();
      el.textContent = `• ${res.product.name} — wasn't in your ${state.scanList}`;
    } else {
      beepOut();
      el.textContent = res.item
        ? `✓ ${res.product.name} — out, ${res.item.quantity} left`
        : `✓ ${res.product.name} — out of your ${state.scanList}`;
    }
    loadList(state.scanList);
  } catch (err) {
    toast(err.message);
  }
}

// Re-acquire the wake lock if the screen turns back on while listening.
document.addEventListener('visibilitychange', async () => {
  if (state.listening && !document.hidden && navigator.wakeLock && !wakeLock) {
    try { wakeLock = await navigator.wakeLock.request('screen'); } catch (e) { /* ignore */ }
  }
});

// ---------- recipes ----------
async function loadRecipes() {
  const listEl = $('#recipesList');
  const emptyEl = $('#recipesEmpty');
  const aiBtn = $('#aiRecipesBtn');
  listEl.innerHTML = '';
  try {
    const { recipes, itemCount, aiAvailable } = await api.recipes();
    aiBtn.hidden = !aiAvailable;
    $('#recipesSub').textContent = itemCount
      ? `Based on the ${itemCount} item${itemCount === 1 ? '' : 's'} in your fridge and pantry right now.`
      : 'Recipes made only from what\'s scanned in your fridge and pantry.';
    emptyEl.hidden = recipes.length > 0;
    recipes.forEach((r) => {
      const card = document.createElement('div');
      card.className = 'recipe-card';
      const badge = r.ready
        ? '<span class="badge-ready">✓ Ready to cook</span>'
        : `<span class="badge-partial">You have ${r.ingredients.filter((i) => i.have).length} of ${r.ingredients.length} ingredients</span>`;
      card.innerHTML = `
        <h3></h3>
        <div class="recipe-meta">${r.time} · Serves ${r.serves} · ${badge}</div>
        <ul class="recipe-ings"></ul>
        <details><summary>How to make it</summary><ol class="recipe-steps"></ol></details>`;
      card.querySelector('h3').textContent = r.name;
      const ul = card.querySelector('.recipe-ings');
      r.ingredients.forEach((ing) => {
        const li = document.createElement('li');
        li.className = ing.have ? 'have' : 'miss';
        li.textContent = ing.have ? `✓ ${ing.name}` : `○ ${ing.name} — not in your fridge`;
        ul.appendChild(li);
      });
      const ol = card.querySelector('.recipe-steps');
      r.steps.forEach((s) => {
        const li = document.createElement('li');
        li.textContent = s;
        ol.appendChild(li);
      });
      listEl.appendChild(card);
    });
  } catch (err) {
    toast(err.message);
  }
}

$('#aiRecipesBtn').addEventListener('click', async () => {
  const btn = $('#aiRecipesBtn');
  btn.textContent = 'Cooking up ideas…';
  btn.disabled = true;
  try {
    const { recipes } = await api.aiRecipes();
    const listEl = $('#recipesList');
    $('#recipesEmpty').hidden = true;
    (recipes || []).forEach((r) => {
      const card = document.createElement('div');
      card.className = 'recipe-card';
      card.innerHTML = `<h3></h3><div class="recipe-meta">AI idea · ${r.time || ''} · Serves ${r.serves || '?'}</div><ul class="recipe-ings"></ul><details open><summary>How to make it</summary><ol class="recipe-steps"></ol></details>`;
      card.querySelector('h3').textContent = r.name;
      const ul = card.querySelector('.recipe-ings');
      (r.ingredients || []).forEach((name) => {
        const li = document.createElement('li');
        li.className = 'have';
        li.textContent = `✓ ${name}`;
        ul.appendChild(li);
      });
      const ol = card.querySelector('.recipe-steps');
      (r.steps || []).forEach((s) => {
        const li = document.createElement('li');
        li.textContent = s;
        ol.appendChild(li);
      });
      listEl.prepend(card);
    });
    toast('AI recipes added');
  } catch (err) {
    if (err.status === 402) {
      toast('AI recipes are Premium — start your free trial');
      showScreen('premium');
    } else {
      toast(err.message);
    }
  } finally {
    btn.textContent = 'Get AI recipe ideas';
    btn.disabled = false;
  }
});

// ---------- premium ----------
function planStatusText() {
  const u = state.user || {};
  if (u.plan === 'founder') return '⭐ Founder — Premium free forever. Thank you for building this.';
  if (u.plan === 'premium' && u.premiumUntil) {
    return `Premium active until ${new Date(u.premiumUntil).toLocaleDateString(undefined, { month: 'long', day: 'numeric', year: 'numeric' })}.`;
  }
  if (u.trialActive && u.trialDaysLeft > 0) {
    const dayWord = u.trialDaysLeft === 1 ? 'day' : 'days';
    return `You're on a Premium free trial — ${u.trialDaysLeft} ${dayWord} left. After that it's $4.99/month.`;
  }
  return "You're on the free plan. Start a 7-day free trial to try Premium — family sharing and AI recipes included.";
}

function shareRow(label, statusText, acceptId) {
  const row = document.createElement('div');
  row.className = 'share-row';
  const span = document.createElement('span');
  span.textContent = label;
  row.appendChild(span);
  if (acceptId) {
    const b = document.createElement('button');
    b.className = 'mini-btn';
    b.textContent = 'Accept';
    b.addEventListener('click', async () => {
      try {
        await api.shareAccept(acceptId);
        toast('Sharing their fridge now');
        loadPremium();
        loadList('fridge');
      } catch (err) { toast(err.message); }
    });
    row.appendChild(b);
  } else {
    const st = document.createElement('span');
    st.className = 'status';
    st.textContent = statusText;
    row.appendChild(st);
  }
  return row;
}

async function loadPremium() {
  const u = state.user || {};
  $('#planStatus').textContent = planStatusText();
  const btn = $('#goPremiumBtn');
  const alreadyPaid = u.isPremium && (u.plan === 'founder' || u.plan === 'premium');
  btn.disabled = alreadyPaid;
  btn.textContent = u.plan === 'founder'
    ? "Premium free forever — you're the founder"
    : u.plan === 'premium'
      ? "You're Premium"
      : u.trialActive
        ? 'Go Premium — $4.99/month after trial'
        : 'Go Premium — start 7-day free trial';
  $('#premiumMsg').hidden = true;
  // Family sharing is a Premium feature: the invite form is only for
  // Premium / trialing / founder users.
  $('#shareForm').style.display = u.isPremium ? '' : 'none';
  $('#shareError').hidden = true;
  const listsEl = $('#shareLists');
  listsEl.innerHTML = '';
  try {
    const { sent, received } = await api.shareList();
    if (received.length) {
      const div = document.createElement('div');
      div.className = 'share-list';
      const h = document.createElement('h4');
      h.textContent = 'Invites for you';
      div.appendChild(h);
      received.forEach((s) => div.appendChild(shareRow(
        s.ownerEmail,
        s.status === 'accepted' ? 'Sharing ✓' : 'Pending',
        s.status === 'pending' ? s.id : null,
      )));
      listsEl.appendChild(div);
    }
    if (sent.length) {
      const div = document.createElement('div');
      div.className = 'share-list';
      const h = document.createElement('h4');
      h.textContent = 'Invites you sent';
      div.appendChild(h);
      sent.forEach((s) => div.appendChild(shareRow(
        s.memberEmail,
        s.status === 'accepted' ? 'Sharing ✓' : 'Pending',
        null,
      )));
      listsEl.appendChild(div);
    }
    if (!sent.length && !received.length) {
      const p = document.createElement('p');
      p.className = 'muted';
      p.textContent = 'No invites yet.';
      listsEl.appendChild(p);
    }
  } catch (err) {
    toast(err.message);
  }
}

$('#goPremiumBtn').addEventListener('click', async () => {
  const msgEl = $('#premiumMsg');
  try {
    const res = await api.subscribe();
    msgEl.textContent = res.message || 'Secure checkout is being set up.';
    msgEl.hidden = false;
  } catch (err) {
    msgEl.textContent = err.message;
    msgEl.hidden = false;
  }
});

$('#shareForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const email = $('#shareEmail').value.trim();
  const errEl = $('#shareError');
  errEl.hidden = true;
  try {
    await api.shareInvite(email);
    $('#shareEmail').value = '';
    toast(`Invite sent to ${email}`);
    loadPremium();
  } catch (err) {
    errEl.textContent = err.message;
    errEl.hidden = false;
  }
});

// ---------- boot ----------
(async function boot() {
  try {
    const { user } = await api.me();
    if (user) {
      state.user = user;
      showApp();
    } else {
      showAuth();
    }
  } catch (err) {
    showAuth();
  }
})();
