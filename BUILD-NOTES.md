# What's in My Fridge — build notes

Standalone public version of Evan's "What's in My Fridge" app, built
Nov 30, 2026. Modelled on the Spirit Home launch build
(`~/workspace/spirit-home-launch/`): same stack (Express 5 + libsql),
same deploy shape (render.yaml, free Render + free Turso, DEPLOY.md).

## What this build is

A fresh standalone app — it does **not** connect to or copy the Muse
artifact's database. A new account starts empty. The two test items from
the Muse version (Coke Zero ×1, Classic Hummus ×1) exist only as the
labelled "Load example items" button on an empty fridge.

## Features (all verified locally — see Verification)

- Free email + password accounts (bcrypt, 30-day session tokens,
  httpOnly cookie). Per-account fridge + pantry.
- Camera barcode scanning: ZXing from CDN, 80 ms decode attempts,
  grocery formats only (UPC/EAN/Code 128/Code 39/ITF), 720p feed,
  WebAudio beep on accept (880 Hz in / 440 Hz out) + vibration.
- Product lookup: Open Food Facts (free, no key), cached in `lookups`
  table. Unknown barcodes still add with a generic name — scanning never
  asks the user to type.
- Bluetooth scanner listening mode: keyboard-wedge capture on the Scan
  tab, auto toggle in/out, bright/lower beeps, Wake Lock while listening,
  ignores real typing in form fields.
- Store Mode: scan a barcode, see whether it is already in fridge/pantry.
- Tappable quantities: ×N badge → inline editor (steppers + typeable
  number, check to save, X to cancel, 0 removes).
- Recipes: local matching against a built-in set of 24 recipes, ranked by
  ingredient coverage (≥60% suggested, 100% flagged "Ready to cook").
  Optional OpenAI endpoint (`POST /api/recipes/ai`) only when
  `OPENAI_API_KEY` is set — never required.
- Look: white mode only, big text/buttons (18px base, 56–64px buttons,
  48px+ tap targets), cool white / steel / icy-blue palette, mobile-first.

## Verification (local, Nov 30 2026)

Run with `PORT=3100 npm start` against the local SQLite file:

- [x] Server starts, `/api/health` returns ok (sqlite-file, local-recipes)
- [x] Sign up creates an account; sign in works; wrong password rejected;
      `/api/me` returns the user while signed in
- [x] Scan a real barcode (Nutella 3017620422003) pulls "Nutella" from
      Open Food Facts and adds it to the fridge
- [x] Scan again increments quantity; scan with mode=out decrements;
      toggle mode adds when absent, removes when present
- [x] Quantity endpoint sets ×N; 0 removes the item
- [x] Store check reports the item as present; unknown barcode reports absent
- [x] Recipes endpoint returns matches ranked by coverage from scanned items
- [x] Items persist across a server restart (SQLite file)
- [x] Frontend loads; ZXing CDN import resolves
- [ ] Camera decode on a real phone — cannot be tested in this VM (no
      camera). Evan to try on his phone, as with the Muse version.
- [ ] Bluetooth scanner end-to-end — needs the physical scanner; the
      listening handler is the same wedge-capture pattern as the Muse
      version.

## Decisions

- Sessions in the DB (not JWT): simple, revocable, no secret to manage.
- `cookie-parser` added for the session cookie (Spirit Home didn't need it).
- Recipes use keyword matching on item names, not a nutrition database —
  keeps it $0 and offline-capable.
- OFF lookup is server-side (avoids CORS issues, enables the cache).
- No seed data on signup: the example-items button is opt-in and labelled.
