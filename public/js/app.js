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
  setExpiry: (id, expiresAt) => api.call(`/api/items/${id}/expiry`, { method: 'POST', body: JSON.stringify({ expiresAt }) }),
  remove: (id) => api.call(`/api/items/${id}`, { method: 'DELETE' }),
  storeCheck: (barcode) => api.call(`/api/store-check/${encodeURIComponent(barcode)}`),
  recipes: () => api.call('/api/recipes'),
  recipesAll: () => api.call('/api/recipes/all'),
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
  itemsHash: null,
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

// ---------- expiry dates ----------
// 'YYYY-MM-DD' parsed as a LOCAL day (new Date('2026-12-05') would be UTC
// midnight — the previous evening in US timezones — so split it by hand).
function parseLocalDate(iso) {
  const [y, m, d] = String(iso || '').split('-').map(Number);
  return new Date(y || 1970, (m || 1) - 1, d || 1);
}
function daysUntilExpiry(item) {
  if (!item || !item.expiresAt) return null; // scanned in before expiry existed
  const today = new Date(); today.setHours(0, 0, 0, 0);
  return Math.round((parseLocalDate(item.expiresAt) - today) / 86400000);
}
function expiryInfo(item) {
  const days = daysUntilExpiry(item);
  if (days === null) return null;
  if (days < 0) return { level: 'expired', text: 'Expired' };
  if (days === 0) return { level: 'expired', text: 'Expires today' };
  if (days === 1) return { level: 'soon', text: '1 day left' };
  if (days <= 3) return { level: 'soon', text: `${days} days left` };
  return { level: 'ok', text: `${days} days left` };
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
$('#fabScan').addEventListener('click', () => showScreen('scan'));

// ---------- auth ----------
function showAuth() {
  $('#authScreen').hidden = false;
  $('#bottomNav').hidden = true;
  $('#fabScan').hidden = true;
  $$('.screen').forEach((s) => { if (s.id !== 'authScreen') s.hidden = true; });
}
function showApp() {
  $('#authScreen').hidden = true;
  $('#bottomNav').hidden = false;
  $('#fabScan').hidden = false;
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

  // Expiry badge under the name: green while fresh, orange at 3 days or
  // less, red when expired or expiring today. No badge when the item has
  // no expiry date (scanned in before this feature existed).
  const info = row.querySelector('.item-info');
  const exp = expiryInfo(item);
  if (exp) {
    const badge = document.createElement('span');
    badge.className = `expiry-badge ${exp.level}`;
    badge.textContent = exp.text;
    info.appendChild(badge);
  }
  // Tap the item itself to change its expiry date or mark it used up.
  info.addEventListener('click', () => openItemModal(item, list));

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
    // Expiring soon: fridge tab only. Items expiring within 3 days (or
    // already expired) go in their own section up top, most urgent first,
    // with a banner counting them — and stay out of the main list below
    // so nothing shows twice.
    let rest = items;
    if (list === 'fridge') {
      const soon = items
        .filter((it) => { const d = daysUntilExpiry(it); return d !== null && d <= 3; })
        .sort((a, b) => daysUntilExpiry(a) - daysUntilExpiry(b));
      const alertEl = $('#expiryAlert');
      const sectionEl = $('#expiringSection');
      const soonEl = $('#expiringList');
      if (soon.length) {
        const expired = soon.filter((it) => daysUntilExpiry(it) <= 0).length;
        alertEl.textContent = expired > 0
          ? `⚠️ ${expired} item${expired === 1 ? '' : 's'} expired — ${soon.length - expired} more expiring soon`
          : `⏰ ${soon.length} item${soon.length === 1 ? '' : 's'} expiring soon`;
        alertEl.classList.toggle('danger', expired > 0);
        alertEl.hidden = false;
        sectionEl.hidden = false;
        soonEl.innerHTML = '';
        soon.forEach((it) => soonEl.appendChild(itemRow(it, list)));
      } else {
        alertEl.hidden = true;
        sectionEl.hidden = true;
        soonEl.innerHTML = '';
      }
      rest = items.filter((it) => !soon.includes(it));
    }
    const byCat = {};
    rest.forEach((it) => { (byCat[it.category] ||= []).push(it); });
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

// ---------- item modal: change expiry date, or mark used up ----------
let modalItem = null;
let modalList = 'fridge';
function openItemModal(item, list) {
  modalItem = item;
  modalList = list;
  $('#itemModalName').textContent = item.name;
  const exp = expiryInfo(item);
  $('#itemModalSub').textContent = `${item.brand ? item.brand + ' · ' : ''}${exp ? exp.text : 'No expiry date'} · ×${item.quantity}`;
  $('#itemExpiryInput').value = item.expiresAt || '';
  $('#itemModal').hidden = false;
}
function closeItemModal() { $('#itemModal').hidden = true; modalItem = null; }

$('#itemExpirySave').addEventListener('click', async () => {
  if (!modalItem) return;
  const value = $('#itemExpiryInput').value || null; // empty date = no expiry
  const res = await api.setExpiry(modalItem.id, value).catch((err) => { toast(err.message); return null; });
  if (!res) return;
  toast(value ? `Expires ${new Date(value + 'T12:00:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}` : 'Expiry date removed');
  closeItemModal();
  loadList(modalList);
});
$('#itemExpiryClear').addEventListener('click', async () => {
  if (!modalItem) return;
  const res = await api.setExpiry(modalItem.id, null).catch((err) => { toast(err.message); return null; });
  if (!res) return;
  toast('Expiry date removed');
  closeItemModal();
  loadList(modalList);
});
$('#itemUsedUp').addEventListener('click', async () => {
  if (!modalItem) return;
  const name = modalItem.name;
  await api.remove(modalItem.id).catch(() => {});
  toast(`${name} used up`);
  closeItemModal();
  loadList(modalList);
});
$$('#itemModal [data-close]').forEach((el) => el.addEventListener('click', closeItemModal));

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

function toastCameraError(err) {
  const name = err && err.name;
  if (name === 'NotAllowedError' || name === 'SecurityError') {
    toast('Camera is blocked — allow camera permission for this site and try again');
  } else if (name === 'NotFoundError' || name === 'OverconstrainedError') {
    toast('No camera found on this device');
  } else if (name === 'NotReadableError') {
    toast('Camera is busy — close other apps using it and try again');
  } else {
    toast('Camera could not start — check your connection and try again');
  }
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
  let controls;
  try {
    controls = await reader.decodeFromConstraints(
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
  } catch (err) {
    toastCameraError(err);
    throw err;
  }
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

// ---------- recipes: photo cards + detail sheet ----------
// KitchenPal-style grid: full food photo, dark time badge top-left, white
// bold dish name overlaid at the bottom. Tap a card to open the recipe.
function photoCard(recipe, { showReady = false, ai = false } = {}) {
  const card = document.createElement('button');
  card.type = 'button';
  card.className = 'recipe-photo-card';
  if (recipe.image) {
    const img = document.createElement('img');
    img.alt = '';
    img.loading = 'lazy';
    img.src = recipe.image;
    img.addEventListener('error', () => {
      img.remove();
      const fb = document.createElement('span');
      fb.className = 'photo-fallback';
      fb.textContent = '🍳';
      card.prepend(fb);
    });
    card.appendChild(img);
  } else {
    const fb = document.createElement('span');
    fb.className = 'photo-fallback';
    fb.textContent = '🍳';
    card.appendChild(fb);
  }
  const badge = document.createElement('span');
  badge.className = 'recipe-time-badge';
  badge.textContent = recipe.time || '';
  card.appendChild(badge);
  if (ai) {
    const tag = document.createElement('span');
    tag.className = 'ai-tag';
    tag.textContent = 'AI';
    card.appendChild(tag);
  } else if (showReady && recipe.ready) {
    const dot = document.createElement('span');
    dot.className = 'recipe-ready-dot';
    dot.textContent = '✓ Ready';
    card.appendChild(dot);
  }
  const name = document.createElement('span');
  name.className = 'recipe-photo-name';
  name.textContent = recipe.name;
  card.appendChild(name);
  card.addEventListener('click', () => openRecipeModal(recipe));
  return card;
}

function openRecipeModal(recipe) {
  const img = $('#modalImg');
  if (recipe.image) {
    img.src = recipe.image;
    img.style.display = '';
  } else {
    img.removeAttribute('src');
    img.style.display = 'none';
  }
  $('#modalTime').textContent = recipe.time || '';
  $('#modalName').textContent = recipe.name;
  $('#modalMeta').textContent = `${recipe.time || ''}${recipe.time ? ' · ' : ''}Serves ${recipe.serves || '?'}`;
  const badgeEl = $('#modalBadge');
  if (Array.isArray(recipe.ingredients) && recipe.ingredients.length && typeof recipe.ingredients[0] === 'object') {
    const have = recipe.ingredients.filter((i) => i.have).length;
    const total = recipe.ingredients.length;
    badgeEl.innerHTML = recipe.ready
      ? '<span class="badge-ready">✓ Ready to cook</span>'
      : `<span class="badge-partial">You have ${have} of ${total} ingredients</span>`;
  } else {
    badgeEl.innerHTML = '';
  }
  const ul = $('#modalIngs');
  ul.innerHTML = '';
  (recipe.ingredients || []).forEach((ing) => {
    const li = document.createElement('li');
    if (typeof ing === 'string') {
      li.textContent = ing;
    } else {
      li.className = ing.have ? 'have' : 'miss';
      li.textContent = ing.have ? `✓ ${ing.name}` : `○ ${ing.name} — not in your fridge`;
    }
    ul.appendChild(li);
  });
  const ol = $('#modalSteps');
  ol.innerHTML = '';
  (recipe.steps || []).forEach((s) => {
    const li = document.createElement('li');
    li.textContent = s;
    ol.appendChild(li);
  });
  $('#recipeModal').hidden = false;
}
function closeRecipeModal() { $('#recipeModal').hidden = true; }
$$('#recipeModal [data-close]').forEach((el) => el.addEventListener('click', closeRecipeModal));
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { closeRecipeModal(); closeItemModal(); } });

async function loadRecipes() {
  const listEl = $('#recipesList');
  const allEl = $('#allRecipesList');
  const emptyEl = $('#recipesEmpty');
  const matchedSection = $('#matchedSection');
  const aiBtn = $('#aiRecipesBtn');
  listEl.innerHTML = '';
  allEl.innerHTML = '';
  try {
    const [matched, all] = await Promise.all([api.recipes(), api.recipesAll()]);
    aiBtn.hidden = !matched.aiAvailable;
    state.itemsHash = matched.itemsHash || all.itemsHash || null;
    const itemCount = matched.itemCount;
    $('#recipesSub').textContent = itemCount
      ? `Based on the ${itemCount} item${itemCount === 1 ? '' : 's'} in your fridge and pantry right now.`
      : 'Recipes made only from what\'s scanned in your fridge and pantry.';
    matchedSection.hidden = matched.recipes.length === 0;
    emptyEl.hidden = matched.recipes.length > 0;
    matched.recipes.forEach((r) => listEl.appendChild(photoCard(r, { showReady: true })));
    all.recipes.forEach((r) => allEl.appendChild(photoCard(r, { showReady: true })));
    // Restore any saved AI ideas for exactly these fridge contents.
    restoreAiIdeas(state.itemsHash);
  } catch (err) {
    toast(err.message);
  }
}

// ---------- AI recipes: stream fast, persist everywhere ----------
// Two layers of persistence so suggestions never vanish on tab switch:
//  (1) localStorage, keyed by the exact fridge-contents hash — instant
//      restore on return, even after a full reload;
//  (2) a server-side cache (same hash) — a repeat request is served
//      instantly with no OpenAI call, and a generation that was still
//      running when the user left finishes server-side and is cached.
// The in-flight stream is never aborted on tab switch: the reader loop
// keeps appending cards while the tab is hidden, and every arrival is
// saved to localStorage the moment it lands.
const AI_LS_PREFIX = 'wimf-ai-recipes:';
let aiRunning = false;
let aiRecipesForHash = null; // { hash, recipes }

function aiStorageKey(hash) { return `${AI_LS_PREFIX}${hash || 'none'}`; }
function saveAiIdeas(hash, recipes) {
  try { localStorage.setItem(aiStorageKey(hash), JSON.stringify({ hash, recipes, savedAt: Date.now() })); } catch (e) { /* storage blocked — server cache still covers it */ }
}
function readAiIdeas(hash) {
  try {
    const raw = localStorage.getItem(aiStorageKey(hash));
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || parsed.hash !== hash || !Array.isArray(parsed.recipes)) return null;
    return parsed.recipes;
  } catch (e) { return null; }
}

function renderAiIdeas(recipes) {
  const section = $('#aiRecipesSection');
  const listEl = $('#aiRecipesList');
  listEl.innerHTML = '';
  if (!recipes || !recipes.length) { section.hidden = true; return; }
  recipes.forEach((r) => listEl.appendChild(photoCard(r, { ai: true })));
  section.hidden = false;
}

function restoreAiIdeas(hash) {
  if (!hash) { renderAiIdeas([]); return; }
  const saved = readAiIdeas(hash);
  if (saved) {
    aiRecipesForHash = { hash, recipes: saved };
    renderAiIdeas(saved);
  } else {
    aiRecipesForHash = null;
    renderAiIdeas([]);
  }
}

async function runAiRecipes() {
  const btn = $('#aiRecipesBtn');
  const hash = state.itemsHash;
  if (aiRunning) return;
  // Already have ideas for exactly what's in the fridge? Show them — no re-run.
  if (hash) {
    const saved = readAiIdeas(hash);
    if (saved && saved.length) {
      aiRecipesForHash = { hash, recipes: saved };
      renderAiIdeas(saved);
      toast('Showing your saved ideas');
      return;
    }
  }
  aiRunning = true;
  btn.disabled = true;
  btn.textContent = '💡 Cooking up ideas…';
  const collected = [];
  const addRecipe = (r) => {
    collected.push(r);
    aiRecipesForHash = { hash, recipes: [...collected] };
    saveAiIdeas(hash, collected); // persist the moment each idea lands
    renderAiIdeas(collected);
  };
  try {
    const res = await fetch('/api/recipes/ai', {
      method: 'POST',
      credentials: 'include',
      headers: { Accept: 'text/event-stream', 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    const contentType = res.headers.get('content-type') || '';
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      const err = new Error(data.error || `Request failed (${res.status})`);
      err.status = res.status;
      throw err;
    }
    if (contentType.includes('application/json')) {
      // Cached or non-streaming answer: whole list at once.
      const data = await res.json();
      (data.recipes || []).forEach(addRecipe);
      if (data.cached) toast('Showing your saved ideas');
    } else if (res.body && res.body.getReader) {
      // Streamed answer: each recipe renders the second it arrives.
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let sseBuf = '';
      let streamDone = false;
      while (!streamDone) {
        const { done: readDone, value } = await reader.read();
        if (readDone) break;
        sseBuf += decoder.decode(value, { stream: true });
        let nl;
        while ((nl = sseBuf.indexOf('\n')) !== -1) {
          const line = sseBuf.slice(0, nl).trim();
          sseBuf = sseBuf.slice(nl + 1);
          if (!line.startsWith('data:')) continue;
          const payload = line.slice(5).trim();
          if (!payload) continue;
          let evt;
          try { evt = JSON.parse(payload); } catch (e) { continue; }
          if (evt.recipe) addRecipe(evt.recipe);
          else if (Array.isArray(evt.recipes)) evt.recipes.forEach(addRecipe);
          else if (evt.error) throw new Error(evt.error);
          else if (evt.done) streamDone = true;
        }
      }
    }
    if (!collected.length) throw new Error('AI recipes are unavailable right now — try the built-in recipes');
    toast('AI recipes added');
  } catch (err) {
    if (err.status === 402) {
      toast('AI recipes are Premium — start your free trial');
      showScreen('premium');
    } else if (collected.length) {
      toast('Showing what came through — tap again for the rest');
    } else {
      toast(err.message);
    }
  } finally {
    aiRunning = false;
    btn.disabled = false;
    btn.textContent = '💡 GET RECIPE IDEAS';
  }
}

$('#aiRecipesBtn').addEventListener('click', runAiRecipes);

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
function hideSplash() {
  const splash = $('#splash');
  if (!splash || splash.classList.contains('hide')) return;
  splash.classList.add('hide');
  setTimeout(() => { splash.hidden = true; }, 500);
}

(async function boot() {
  const startedAt = Date.now();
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
  } finally {
    // Keep the splash up at least ~900ms so it reads as a loading screen,
    // then fade it out. The /api/me call above already woke the server,
    // so the first real request after this is fast.
    const wait = Math.max(0, 900 - (Date.now() - startedAt));
    setTimeout(hideSplash, wait);
  }
})();
