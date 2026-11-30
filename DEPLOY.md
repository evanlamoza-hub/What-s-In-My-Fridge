# What's in My Fridge — deploy guide (free tier, $0)

Recommended stack: **Render free web service + Turso free hosted SQLite.**
Why this pair: the free Render web service needs no credit card and deploys
straight from GitHub, but Render's free Postgres **expires 30 days after
creation and then deletes the data** — unusable for an app that must remember
your fridge. Turso's free tier is permanent (9 GB, 500 databases) and speaks
the same libsql driver the app already uses locally, so the code does not
change between dev and prod.

Everything below is free. The only thing that costs money later is an
optional custom domain (~$12/year) — skip it for now.

## 1. Put the code on GitHub (free)

1. Create a GitHub account (free) at https://github.com if needed.
2. Create a new repository, e.g. `whats-in-my-fridge`. Public or private,
   either works.
3. Push this folder into it:
   ```bash
   cd whats-in-my-fridge-public
   git init
   git add .
   git commit -m "What's in My Fridge — public app"
   git branch -M main
   git remote add origin https://github.com/YOURNAME/whats-in-my-fridge.git
   git push -u origin main
   ```
   Do **not** commit `.env` or `data/*.db` — they are in `.gitignore`.

## 2. Create the Turso database (free, permanent)

1. Sign up at https://turso.tech (free tier, no card).
2. Create a database, e.g. `whats-in-my-fridge`. In the dashboard:
   **Databases → Create Database**.
3. Create an auth token for it: **Databases → your database → Create Token**.
4. Copy two values:
   - the database URL — looks like `libsql://whats-in-my-fridge-YOURNAME.turso.io`
   - the auth token — a long `eyJ...` string
   These go into Render as environment variables in step 3.

## 3. Deploy on Render (free, no card)

1. Sign up at https://render.com (free tier, no card required).
2. **New → Web Service → Build and deploy from a Git repository** →
   pick the `whats-in-my-fridge` repo.
3. Render reads `render.yaml` in this repo: Node, `npm install`,
   `npm start`, free plan. (Or set it manually: Build Command
   `npm install`, Start Command `npm start`.)
4. Add environment variables in the Render dashboard:
   - `TURSO_DATABASE_URL` = your Turso database URL
   - `TURSO_AUTH_TOKEN` = your Turso auth token
   - `OPENAI_API_KEY` = (optional) only if you want the AI recipe button.
     Leave it out and the built-in recipes still work.
5. Deploy. The first deploy creates the database tables automatically.
6. Render gives you a public URL like
   `https://whats-in-my-fridge.onrender.com`.
   **Free-tier note:** the service spins down after 15 minutes idle and
   takes ~1 minute to wake on the first visit. That is the only free-tier
   cost.

## 4. Use it

1. Open the Render URL on your phone.
2. Create a free account (email + password) — your fridge and pantry are
   saved to that account.
3. Add it to your home screen: in your phone browser, **Share → Add to
   Home Screen**. It opens full-screen like a real app.
4. Share the same URL with anyone — they create their own free account
   and get their own fridge. Your items stay yours.

## 5. Bluetooth scanner (optional, hardware)

The app already has the listening mode built in. Any Bluetooth barcode
scanner that works as a "keyboard wedge" (it types the barcode like a
keyboard) works: pair it to the phone, open the Scan tab, tap
**Start listening**, and swipe items past it. No app changes needed.

Verified stand-style options (no true magnetic fridge-mount scanner exists
at home prices): ScanAvenger 1D with stand ~$54.65 (Newegg), Alacrity
MJ-6709 ~$23 on sale. The stand sits on top of or beside the fridge; a
cheap magnetic strip can stick it to the door if wanted.

## Optional: OpenAI key (what it unlocks)

Without a key, the app works end to end — accounts, scanning, lookup,
listening mode, store mode, quantities, and the built-in recipes all work.

With `OPENAI_API_KEY` set (pay-as-you-go; the recipe calls are tiny):
- A "Get AI recipe ideas" button appears on the Recipes tab and invents
  recipes from exactly what you have scanned.

**Never commit a key.** Put it only in Render's environment variables.

## Optional: custom domain (later, ~$12/year)

When ready: buy a domain at a registrar (Cloudflare Registrar, Namecheap,
or Porkbun — all ~$10–15/year), then in Render: **Settings → Custom
Domain** and follow the DNS steps. Nothing in the code needs to change.
