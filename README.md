# House Watch

A private web app for a house-sitter / handyman, made for the iPhone:

- **Houses** — address (opens Maps), owner's phone (tap to call), access notes (gate code, key, alarm) and notes.
- **Check in** — one big button per house; each check-in adds the visit price ($30 by default, changeable in Settings).
- **Money** — per house: Owed, This month and All time, plus a running total across all houses on the Today screen.
  **Mark paid** when the owner pays; **Add expense** for things bought for the house (light bulbs, salt) so they're billed too.
- **Work log** — every check-in, payment and expense per house. Past check-ins can be added or fixed, with notes and photos.
- **Calendar** — one-off or repeating jobs (every N days, weekly on chosen days, monthly), month view and a 14-day list.
- **Reminders** — phone notifications at the time, 1 hour before, the morning of (8 AM) or the day before (6 PM). Anything overdue stays red on the Today screen until it's marked done.

It runs entirely on Cloudflare's free plan (no credit card): a Worker for the app and API, D1 for data, R2 for photos, and a once-a-minute timer that sends due reminders even when the app is closed.

![Today](docs/screenshots/home.png)

---

## 1. Put it online (one time, ~15 minutes)

You need a computer with [Node.js](https://nodejs.org) 20 or newer, and a free [Cloudflare account](https://dash.cloudflare.com/sign-up).

```sh
# in this folder
npm install --legacy-peer-deps
npx wrangler login                          # opens a browser to sign in to Cloudflare

npx wrangler d1 create house-watch          # prints a database_id
#   → paste that id into wrangler.jsonc, replacing REPLACE_WITH_YOUR_D1_ID
npx wrangler r2 bucket create house-watch-photos
npx wrangler d1 migrations apply house-watch --remote
```

> R2 needs to be switched on once in the Cloudflare dashboard (R2 → "Get started"). It's free up to 10 GB.

Set the secrets. `wrangler secret put` asks for each value:

```sh
node scripts/gen-vapid.mjs                  # prints VAPID_PUBLIC_KEY=… and VAPID_PRIVATE_KEY=…

npx wrangler secret put APP_PASSWORD        # the password he'll sign in with: make it long (4+ random words)
npx wrangler secret put SESSION_SECRET      # any long random text, e.g. from: openssl rand -hex 32
npx wrangler secret put VAPID_PUBLIC_KEY    # from gen-vapid
npx wrangler secret put VAPID_PRIVATE_KEY   # from gen-vapid
npx wrangler secret put VAPID_SUBJECT       # mailto: plus your email, e.g. mailto:you@example.com
```

Then deploy:

```sh
npm run deploy
```

It prints the app's address, like `https://house-watch.<your-name>.workers.dev`.

To publish a later update, run `npm run deploy` again. If an update adds files to `migrations/`, run
`npx wrangler d1 migrations apply house-watch --remote` first.

## 2. Install it on the iPhone

1. Open the app's address in **Safari** and sign in.
2. Tap the **Share** button → **Add to Home Screen** → **Add**.
3. Open **House Watch** from the Home Screen (not from Safari).
4. Go to **Settings** → **Turn on notifications** → **Allow**.
5. Tap **Send test**. A notification should arrive within a few seconds.

The password protects every house's access notes. After 10 wrong tries, sign-in pauses for 15 minutes.
Signing out only signs out that phone. To sign out everywhere (e.g. a lost phone), set a new
`SESSION_SECRET` with `npx wrangler secret put SESSION_SECRET`.

Notifications on iPhone only work in the Home Screen app (iOS 16.4 or newer), not in a Safari tab.
Reminder times use the time zone set in Settings (default America/New_York).

## 3. Free-plan limits

Far beyond what one person needs: Workers 100,000 requests/day, D1 5 GB, R2 10 GB of photos
(photos are shrunk on the phone to about 300 KB before upload). The reminder timer uses
1,440 runs a day, well within limits.

---

## Development

```sh
npm install --legacy-peer-deps   # --legacy-peer-deps works around an npm bug with these packages
npm test                         # API + logic tests, run inside the Workers runtime
npm run typecheck
npm run e2e                      # builds, starts a local server, drives the app in headless Chromium
                                 # (needs the `playwright` package) and saves docs/screenshots/
```

Run locally with your own `.dev.vars` (copy `.dev.vars.example`):

```sh
npm run db:local
npm run dev                      # http://localhost:8787
```

### Layout

| Path | What it is |
|------|------------|
| `src/` | Worker: `app.ts` (routes), `auth.ts`, `time.ts` (time zones & repeats), `push.ts` (reminders), `routes/*` |
| `migrations/` | Database schema |
| `web/` | Front end (Vite, plain TypeScript): `screens/*`, `sw.js` (service worker), manifest, icons |
| `test/` | Vitest tests |
| `e2e/smoke.cjs` | End-to-end walk-through |
| `docs/superpowers/` | Design and implementation plan |
