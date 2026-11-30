# What's in My Fridge — standalone public app

Scan groceries as they load into the fridge (or pantry) and always know
what you have — no more rebuying what is already there. Built to run at
**$0**: free Render hosting + free Turso database + free Open Food Facts
barcode lookup. No paid service anywhere, no API key required.

## Features

- **Free accounts** — email + password sign up / sign in. Each account has
  its own fridge and pantry. Passwords are bcrypt-hashed; sessions are
  30-day tokens in an httpOnly cookie.
- **My Fridge + Pantry tabs** — separate lists, same scanning flow.
- **Camera barcode scanning** — fast decode (80 ms attempts, grocery
  formats only), a beep the moment a barcode is accepted (bright = in,
  lower = out), and the product name pulled automatically from
  Open Food Facts (free, no key). Results are cached locally.
- **Bluetooth scanner listening mode** — pair a keyboard-wedge Bluetooth
  scanner, tap **Start listening**, and set the phone by the fridge.
  Every swipe feeds straight in: new items go in with a bright beep, items
  already in the list come out with a lower beep. The screen stays awake
  while listening.
- **Store Mode** — scan a barcode in the store to check "do I have this?"
  before buying it.
- **Tappable quantities** — tap the ×N count on any item to edit it
  (steppers + typeable number; 0 removes the item).
- **Recipes tab** — suggests real recipes using only what you actually
  have scanned in fridge + pantry. Matching runs locally against a
  built-in recipe set, so it works with no key at all. If
  `OPENAI_API_KEY` is set, an extra "Get AI recipe ideas" button appears.
- **Look** — white mode only, big text and buttons, cool white / steel /
  icy-blue palette, mobile-first, premium finish.
- **Scan-only flow** — no typing to add items; the barcode pulls the
  product name automatically.

## Premium — $4.99/month, 7-day free trial

- **Price:** $4.99/month, monthly only (no yearly option). Every new
  account starts with a **7-day free Premium trial** — no card.
- **Premium features:** (1) **Family sharing** — one shared fridge for
  the whole household (invite by email; the invitee accepts and then
  reads/writes the owner's fridge + pantry, and shares the owner's
  Premium); (2) **AI recipes** — the "Get AI recipe ideas" button
  (requires `OPENAI_API_KEY` to be set, and Premium/trial/founder).
  Built-in local recipes stay free for everyone.
- **Free forever:** scan in/out (camera + Bluetooth listening mode),
  fridge, pantry, Store Mode, tappable quantities, built-in recipes.
- **Founder free forever:** the account whose email is in
  `FOUNDER_EMAILS` (comma separated, defaults to
  `evan.lamoza@gmail.com`) is Premium free forever, and family members
  in their shared fridge get Premium free through the household.
- **Checkout is NOT wired yet:** the "Go Premium" button calls
  `POST /api/premium/subscribe`, which answers `{status: "coming_soon"}`
  and never charges anything. Real Stripe checkout wiring is a separate
  step — see `server/premium.js` and `stripe_customer_id` on users.

## Run it locally

```bash
npm install
npm start
# open http://localhost:3000
```

Local dev uses a SQLite file in `./data/fridge.db` — no accounts or
services needed. Create an account in the app, scan a barcode, and it
persists across restarts.

## Deploy it free

See [DEPLOY.md](DEPLOY.md) — GitHub + Render + Turso, all free tiers,
about 15 minutes. The app has no public link until you deploy it; the
deployed URL is yours to share.

## Project layout

```
server/
  index.js    Express app + all API routes
  db.js       libsql client (local file in dev, Turso in prod) + schema
  auth.js     bcrypt passwords + session tokens
  lookup.js   Open Food Facts barcode lookup (free) + cache
  recipes.js  local ingredient→recipe matching + optional OpenAI
  premium.js  Premium plans, 7-day trials, founder, family sharing
public/
  index.html  single-page app (auth, fridge, pantry, scan, store, recipes)
  css/style.css  white mode, big type, icy-blue palette
  js/app.js   camera scanning (ZXing), beeps, listening mode, wake lock
render.yaml   Render free web service definition
```

## Notes

- This is a fresh standalone app. It does **not** connect to the Muse
  version's database — every new account starts empty.
- The "Load example items" button on an empty fridge adds Coke Zero
  (Coca-Cola) and Classic Hummus (Trader Joe's) as labelled examples.
- Render's free tier spins down after 15 minutes idle and takes ~1 minute
  to wake on the first visit. That is the only free-tier cost.
