# Google Play Guide — What's in My Fridge

Plain steps for Evan. Nothing here needs a developer — it's all taps in
Google Play Console, with your own Google account and your own card.

## What's already done (you don't need to do any of this)

- The Android app is **built, signed, and ready to upload**:
  `android/whats-in-my-fridge-release.aab` (1.0 MB, version 1.0.0)
- Package name: `com.lamozah.whatsinmyfridge`
- It's a Trusted Web Activity — it opens the live web app
  (https://what-s-in-my-fridge-vzh2.onrender.com) inside an Android app shell.
- Store listing assets are ready in `play-store/`:
  app icon, feature graphic, 5 phone screenshots, and the exact short +
  full descriptions to paste in (see `play-store/LISTING.md`).
- Privacy policy page is in the app:
  https://what-s-in-my-fridge-vzh2.onrender.com/privacy.html
- The signing keystore is at `android/release.keystore`.

## ⚠️ BEFORE ANYTHING ELSE — back up the keystore

**Copy `android/release.keystore` AND `android/keystore-passwords.txt`
somewhere safe right now — your password manager and a USB drive, or
Google Drive. If this file is lost, Google will never let you update this
app again. There is no reset, no recovery, no appeal. A new keystore means
a brand-new app listing and all your users start over.**

Do this before you upload anything.

## One thing that must go live first

The file `public/.well-known/assetlinks.json` has to be live at
https://what-s-in-my-fridge-vzh2.onrender.com/.well-known/assetlinks.json
before the app will open full-screen without a browser bar. That file is
already written — it just needs to be deployed through the normal
GitHub → Render deploy. Do that first, then check the URL loads in your
phone's browser. (The PWA files, icons, privacy page, and manifest need
the same deploy — they're all in the repo already.)

## Step 1 — Create your Google Play developer account ($25, one time)

1. Go to https://play.google.com/console and sign in with your Google
   account (evan.lamoza@gmail.com).
2. Choose **Personal** account (not Organization).
3. Pay the **$25 one-time** registration fee with your card. That's the
   only money Google Play costs — no yearly fee.
4. Fill in your developer name and contact details. Google will verify
   your identity (usually a photo ID) — that can take a day or two.

## Step 2 — Create the app

1. In Play Console, tap **Create app**.
2. App name: **What's in My Fridge**
3. Default language: English (United States). App or game: **App**.
   Free or paid: **Free** (the app itself is free; Premium is an
   in-app subscription later — see the warning below).
4. Fill in the declarations (privacy policy URL, app access, ads, content
   rating, target audience, data safety). The answers are written out for
   you in `play-store/LISTING.md` — copy from there.

## Step 3 — Upload the app bundle

1. Go to **Release → Production** (or **Testing → Closed testing** first —
   see Step 4) → **Create new release**.
2. Upload `android/whats-in-my-fridge-release.aab`.
3. Google will check it (takes a few minutes). Fix anything it flags.

## Step 4 — The 14-day closed test (required, no way around it)

**Google requires every new personal developer account to run a closed
test for 14 days with at least 12 testers before the app can go public.**

What that means in plain words:
- You pick at least **12 people** (friends, family — anyone with an
  Android phone and a Gmail address) and add their emails as testers in
  Play Console under **Testing → Closed testing**.
- They get a link, opt in, and install the app from a private Play link.
  Only those 12+ people can see or install it — nobody else.
- The app has to stay in this closed test for **14 full days**, and those
  testers have to actually install and open it. Google counts it.
- After 14 days, the **Apply for production access** button unlocks and
  you can submit the app for public review.

Tips:
- Add more than 12 testers (aim for 15–20) in case some don't install it.
- Ask them to open the app at least once and sign up — Google wants real
  usage, not just installs.
- The 14 days start when the closed test goes live, not when you create it.

## Step 5 — Go public

1. After the 14 days, tap **Apply for production access** and answer
   Google's questions.
2. Once approved, create a **Production release** with the same `.aab`,
   fill in the store listing (name, descriptions, icon, feature graphic,
   screenshots — all in `play-store/`), and submit.
3. Google reviews it (usually 1–3 days). Then it's live for everyone.

## ⚠️ Do NOT declare the Premium subscription yet

The app's Premium button currently answers "coming soon" — it does not
take any payment. **Do not declare an in-app purchase or subscription in
Play Console until Play Billing is wired into the app.** Declaring one
you don't actually have will get the listing rejected. Wiring Play
Billing (so the $4.99/month trial + subscription charges through Google
Play) is the next build job, before anyone is charged. The closed test
works fine without it.

## Quick facts

| | |
|---|---|
| App | What's in My Fridge — v1.0.0 (version code 1) |
| Package | com.lamozah.whatsinmyfridge |
| AAB | `android/whats-in-my-fridge-release.aab` (1,049,418 bytes, SHA-256 `1a3062626fe16ced202dc81fe5f9219c2229956b7525f887c6433f8eb8e2a6b7`) |
| Signing cert SHA-256 | `9D:29:02:2C:34:98:B2:D0:54:50:CB:0E:73:18:F1:14:39:F0:D7:FE:24:21:AC:08:73:E1:98:18:15:72:CD:04` |
| Min Android | 7.0 (API 24) — covers basically every phone in use |
| Price | Free app. Premium $4.99/month, 7-day free trial (billing not wired yet) |
| Your fee | $25 one time to Google. Nothing else. |
| Closed test | 14 days, 12+ testers, then production access |
