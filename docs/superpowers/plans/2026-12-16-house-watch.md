# House Watch Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A private, installable web app (PWA) for one handyman to track houses, clock time and work, plan a calendar of visits/jobs, and get push reminders on his iPhone.

**Architecture:** One Cloudflare Worker serves a JSON API under `/api/*` (Hono) and static front-end assets for everything else. Data lives in D1 (SQLite), photos in R2. A cron trigger runs every minute, finds reminders that are due and sends Web Push to his subscribed device(s). The front end is a Vite-built vanilla TypeScript single-page app with a hash router, a web manifest and a service worker.

**Tech Stack:** TypeScript, Cloudflare Workers + D1 + R2 + Cron Triggers, `wrangler@4`, `hono@^4`, `@block65/webcrypto-web-push@^2`, Vite (front end), Vitest 4 + `@cloudflare/vitest-plugin` (tests run inside workerd), Playwright (end-to-end smoke).

**Spec:** `docs/superpowers/specs/2026-12-16-house-watch-design.md`

## Global Constraints

- Single user. One password from secret `APP_PASSWORD`; sessions signed with secret `SESSION_SECRET`; cookie `hw_session`, HttpOnly, Secure, SameSite=Lax, 365 days.
- Every `/api/*` route except `POST /api/login` and `GET /api/push/key` returns 401 without a valid session.
- Times stored as UTC ISO strings (`2026-12-16T14:00:00.000Z`). Local dates are `YYYY-MM-DD`; local times are `HH:MM`. Time zone lives in `settings.timezone` and defaults to `America/New_York`.
- Reminder choices are exactly: `none`, `at` (at due time), `1h` (1 hour before), `morning` (08:00 local on due date), `day_before` (18:00 local the day before).
- Repeat kinds are exactly: `none`, `days` (every N days from start date), `weekly` (chosen weekdays, 0=Sun…6=Sat), `monthly` (same day number as start date; clamped to the month's last day).
- Houses are archived, never hard-deleted (history is kept).
- Phone-first UI: tap targets at least 44 px, base font 17 px, works at 375 px wide, respects iPhone safe areas.
- npm in this environment needs `--legacy-peer-deps` for installs (npm arborist bug); `package.json` has `"type": "module"`.
- No paid services. No client-side frameworks beyond Vite.

## Review Focus

1. **Daylight saving time:** a task set for 09:00 must stay 09:00 local before and after a DST change (pinned in Task 2).
2. **Monthly on the 31st:** months without that day fall on the month's last day, and the series returns to the 31st afterward (pinned in Task 2).
3. **Forgot to clock out / clocked in twice:** a second clock-in while one entry is open is refused with 409 naming the open house; an end time before the start time is rejected with 400 (pinned in Task 4).
4. **Duplicate or dead notifications:** two overlapping cron runs must not send the same reminder twice; an expired subscription (404/410) is deleted while others still receive the push (pinned in Task 6).
5. **Missed while offline:** a reminder whose time passed while the cron could not send (e.g. no subscription yet) is still sent once on the next run, and an overdue item stays on the home screen until marked done (pinned in Tasks 5 and 6).

---

## File Structure

```
wrangler.jsonc            Worker config: D1 "DB", R2 "PHOTOS", assets ./dist/client, cron "* * * * *"
vite.config.ts            Front-end build (root web/, out dist/client)
vitest.config.ts          Worker tests via @cloudflare/vitest-plugin, applies migrations
migrations/0001_init.sql  Schema
src/index.ts              Worker entry: { fetch: app.fetch, scheduled }
src/app.ts                Hono app; mounts route modules; auth middleware
src/env.ts                Env type
src/auth.ts               Session sign/verify, login route, middleware
src/time.ts               Time zone + recurrence + reminder-time pure functions
src/routes/houses.ts      Houses CRUD/archive
src/routes/entries.ts     Time entries, clock in/out, totals, photos
src/routes/tasks.ts       Calendar items, occurrences, done, calendar range, today
src/routes/settings.ts    Settings get/put
src/clock.ts              nowIso() — real time, or x-test-now header in tests
src/push.ts               Subscriptions routes + sendReminders(env, now)
test/*.test.ts            One test file per src module
web/index.html, web/main.ts, web/api.ts, web/router.ts, web/ui.ts, web/styles.css
web/screens/*.ts          login, home, houses, house, house-form, entry-form, calendar, task-form, settings
web/public/manifest.webmanifest, web/public/sw.js, web/public/icons/*.png
scripts/make-icons.mjs, scripts/gen-vapid.mjs
e2e/smoke.spec.ts         Playwright against `wrangler dev`
README.md                 Setup, deploy, install-on-iPhone steps
```

## Data Model (migration `0001_init.sql`)

```sql
CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE houses (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, address TEXT NOT NULL DEFAULT '',
  owner_name TEXT NOT NULL DEFAULT '', owner_phone TEXT NOT NULL DEFAULT '',
  access_notes TEXT NOT NULL DEFAULT '', notes TEXT NOT NULL DEFAULT '',
  archived INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL);
CREATE TABLE time_entries (
  id INTEGER PRIMARY KEY, house_id INTEGER NOT NULL REFERENCES houses(id),
  start_at TEXT NOT NULL, end_at TEXT, note TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL);
CREATE INDEX time_entries_house ON time_entries(house_id, start_at);
CREATE TABLE photos (
  id INTEGER PRIMARY KEY, entry_id INTEGER NOT NULL REFERENCES time_entries(id) ON DELETE CASCADE,
  r2_key TEXT NOT NULL, content_type TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE tasks (
  id INTEGER PRIMARY KEY, house_id INTEGER NOT NULL REFERENCES houses(id),
  title TEXT NOT NULL, notes TEXT NOT NULL DEFAULT '',
  start_date TEXT NOT NULL, time_of_day TEXT NOT NULL DEFAULT '09:00',
  repeat_kind TEXT NOT NULL DEFAULT 'none', repeat_every INTEGER NOT NULL DEFAULT 1,
  repeat_weekdays TEXT NOT NULL DEFAULT '', remind TEXT NOT NULL DEFAULT 'morning',
  active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL);
CREATE TABLE occurrences (
  id INTEGER PRIMARY KEY, task_id INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  due_date TEXT NOT NULL, due_at TEXT NOT NULL, remind_at TEXT,
  reminded_at TEXT, done_at TEXT, UNIQUE(task_id, due_date));
CREATE INDEX occurrences_open ON occurrences(done_at, due_at);
CREATE INDEX occurrences_remind ON occurrences(reminded_at, remind_at);
CREATE TABLE push_subscriptions (
  endpoint TEXT PRIMARY KEY, p256dh TEXT NOT NULL, auth TEXT NOT NULL, created_at TEXT NOT NULL);
```

**Occurrence rule (the one non-obvious design point):** each active task has exactly one *open* occurrence row, its next due date. Marking it done sets `done_at` and inserts the next one: the first scheduled date strictly after `max(due_date, today_local)`. A one-off task (`repeat_kind = 'none'`) gets no next row. Future dates beyond the open one are *projected* for the calendar, not stored. Editing a task's schedule deletes its open (not done) occurrence and inserts a fresh one from today.

---

### Task 1: Scaffold, schema, and login

**Files:**
- Create: `package.json`, `tsconfig.json`, `wrangler.jsonc`, `vitest.config.ts`, `test/setup.ts`, `test/env.d.ts`, `migrations/0001_init.sql`, `src/index.ts`, `src/app.ts`, `src/env.ts`, `src/auth.ts`, `.gitignore`, `.dev.vars.example`
- Test: `test/auth.test.ts`

**Interfaces:**
- Produces: `type Env = { DB: D1Database; PHOTOS: R2Bucket; ASSETS: Fetcher; APP_PASSWORD: string; SESSION_SECRET: string; VAPID_PUBLIC_KEY: string; VAPID_PRIVATE_KEY: string; VAPID_SUBJECT: string }` in `src/env.ts`.
- Produces: `app: Hono<{ Bindings: Env }>` exported from `src/app.ts`; later tasks add routers with `app.route('/api/houses', houses)` etc. (each route module exports `default` a `Hono<{ Bindings: Env }>`).
- Produces: `signSession(secret: string, expMs: number): Promise<string>`, `verifySession(secret: string, token: string, nowMs: number): Promise<boolean>` in `src/auth.ts`.
- Produces: test helper `login(): Promise<string>` in `test/helpers.ts` returning a `Cookie` header value, and `api(path, init?)` that calls `SELF.fetch('https://hw.test' + path)` with that cookie.

Setup notes: `wrangler.jsonc` has `compatibility_date: "2026-12-01"`, `compatibility_flags: ["nodejs_compat"]`, `assets: { directory: "./dist/client", binding: "ASSETS", not_found_handling: "single-page-application", run_worker_first: ["/api/*"] }`, `triggers.crons: ["* * * * *"]`. Vitest config passes test-only `APP_PASSWORD="test-pass"`, `SESSION_SECRET="test-secret"`, migrations as `TEST_MIGRATIONS` binding (pattern verified working in this container). Create `dist/client/.gitkeep` so the assets directory exists before the first front-end build.

- [ ] **Step 1: Write failing tests in `test/auth.test.ts`**

```ts
it('rejects api calls without a session', async () => {
  expect((await SELF.fetch('https://hw.test/api/houses')).status).toBe(401);
});
it('rejects a wrong password', async () => {
  const r = await SELF.fetch('https://hw.test/api/login', { method: 'POST', body: JSON.stringify({ password: 'nope' }), headers: { 'content-type': 'application/json' } });
  expect(r.status).toBe(401);
});
it('logs in and sets a 1-year HttpOnly cookie', async () => {
  const r = await SELF.fetch('https://hw.test/api/login', { method: 'POST', body: JSON.stringify({ password: 'test-pass' }), headers: { 'content-type': 'application/json' } });
  expect(r.status).toBe(200);
  const c = r.headers.get('set-cookie')!;
  expect(c).toMatch(/hw_session=/); expect(c).toMatch(/HttpOnly/i); expect(c).toMatch(/Max-Age=31536000/);
});
it('accepts the session cookie', async () => {
  expect((await api('/api/me')).status).toBe(200);
});
it('rejects a tampered or expired token', async () => {
  const t = await signSession('s', Date.now() + 1000);
  expect(await verifySession('s', t + 'x', Date.now())).toBe(false);
  expect(await verifySession('s', t, Date.now() + 2000)).toBe(false);
});
```

- [ ] **Step 2: Run `npx vitest run test/auth.test.ts`** — expected: FAIL (modules missing).
- [ ] **Step 3: Implement scaffold + `src/auth.ts`.** Token = `base64url(exp) + '.' + base64url(HMAC-SHA256(secret, exp))` via `crypto.subtle`; compare with a constant-time loop. Routes: `POST /api/login`, `POST /api/logout` (clears cookie), `GET /api/me` → `{ ok: true }`. Middleware on `/api/*` skips `/api/login` and `/api/push/key`.
- [ ] **Step 4: Run `npx vitest run`** — expected: PASS (5 tests).
- [ ] **Step 5: Commit** `git add -A && git commit -m "Scaffold worker, schema, and password login"`

### Task 2: Time and recurrence functions

**Files:**
- Create: `src/time.ts`
- Test: `test/time.test.ts`

**Interfaces:**
- Produces (all pure, in `src/time.ts`):
  - `type Schedule = { start_date: string; time_of_day: string; repeat_kind: 'none'|'days'|'weekly'|'monthly'; repeat_every: number; repeat_weekdays: string }`
  - `type Remind = 'none'|'at'|'1h'|'morning'|'day_before'`
  - `localToUtc(date: string, time: string, tz: string): string` — UTC ISO
  - `utcToLocalDate(iso: string, tz: string): string`
  - `nextDueDate(s: Schedule, after: string): string | null` — first scheduled local date strictly after `after`; for `none` returns `start_date` if `start_date > after` else null
  - `firstDueDate(s: Schedule, onOrAfter: string): string | null`
  - `expandDates(s: Schedule, from: string, to: string): string[]` — inclusive range, capped at 400 results
  - `remindAt(dueDate: string, time: string, remind: Remind, tz: string): string | null` — UTC ISO
  - `weekStart(localDate: string): string` (Monday), `monthStart(localDate: string): string`

`localToUtc` approach: guess UTC = local-as-UTC, read the zone offset at that instant with `Intl.DateTimeFormat(..., { timeZone, hourCycle: 'h23', ... }).formatToParts`, correct once, then re-check the offset (handles DST edges). Times that don't exist (spring-forward gap) move forward to the next valid minute.

- [ ] **Step 1: Write failing tests in `test/time.test.ts`**

```ts
const NY = 'America/New_York';
it('converts local to UTC across DST', () => {
  expect(localToUtc('2026-03-07', '09:00', NY)).toBe('2026-03-07T14:00:00.000Z'); // EST
  expect(localToUtc('2026-03-09', '09:00', NY)).toBe('2026-03-09T13:00:00.000Z'); // EDT
});
it('moves a nonexistent spring-forward time forward', () => {
  expect(localToUtc('2026-03-08', '02:30', NY)).toBe('2026-03-08T07:30:00.000Z'); // = 03:30 EDT
});
it('every 3 days from start', () => {
  const s = { start_date: '2026-12-01', time_of_day: '09:00', repeat_kind: 'days', repeat_every: 3, repeat_weekdays: '' } as const;
  expect(nextDueDate(s, '2026-12-01')).toBe('2026-12-04');
  expect(nextDueDate(s, '2026-12-05')).toBe('2026-12-07');
  expect(firstDueDate(s, '2026-11-20')).toBe('2026-12-01');
});
it('weekly Mon/Thu', () => {
  const s = { start_date: '2026-12-01', time_of_day: '09:00', repeat_kind: 'weekly', repeat_every: 1, repeat_weekdays: '1,4' } as const;
  expect(expandDates(s, '2026-12-01', '2026-12-10')).toEqual(['2026-12-03', '2026-12-07', '2026-12-10']);
});
it('monthly on the 31st clamps and recovers', () => {
  const s = { start_date: '2026-01-31', time_of_day: '09:00', repeat_kind: 'monthly', repeat_every: 1, repeat_weekdays: '' } as const;
  expect(expandDates(s, '2026-01-01', '2026-04-30')).toEqual(['2026-01-31', '2026-02-28', '2026-03-31', '2026-04-30']);
});
it('one-off', () => {
  const s = { start_date: '2026-12-20', time_of_day: '10:00', repeat_kind: 'none', repeat_every: 1, repeat_weekdays: '' } as const;
  expect(nextDueDate(s, '2026-12-19')).toBe('2026-12-20');
  expect(nextDueDate(s, '2026-12-20')).toBeNull();
});
it('reminder times', () => {
  expect(remindAt('2026-12-20', '10:00', 'at', NY)).toBe('2026-12-20T15:00:00.000Z');
  expect(remindAt('2026-12-20', '10:00', '1h', NY)).toBe('2026-12-20T14:00:00.000Z');
  expect(remindAt('2026-12-20', '10:00', 'morning', NY)).toBe('2026-12-20T13:00:00.000Z');
  expect(remindAt('2026-12-20', '10:00', 'day_before', NY)).toBe('2026-12-19T23:00:00.000Z');
  expect(remindAt('2026-12-20', '10:00', 'none', NY)).toBeNull();
});
it('week starts Monday', () => { expect(weekStart('2026-12-20')).toBe('2026-12-14'); });
```

- [ ] **Step 2: Run `npx vitest run test/time.test.ts`** — expected: FAIL.
- [ ] **Step 3: Implement `src/time.ts`.** Do date arithmetic on `YYYY-MM-DD` via `Date.UTC` (no local-time `Date` methods).
- [ ] **Step 4: Run `npx vitest run test/time.test.ts`** — expected: PASS.
- [ ] **Step 5: Commit** `git commit -am "Add time zone and recurrence helpers"` (add the new files first).

### Task 3: Houses and settings API

**Files:**
- Create: `src/routes/houses.ts`, `src/routes/settings.ts`, `test/helpers.ts` (if not created in Task 1)
- Modify: `src/app.ts`
- Test: `test/houses.test.ts`

**Interfaces:**
- Consumes: `app`, `Env`, test `api()`.
- Produces: `type House = { id: number; name: string; address: string; owner_name: string; owner_phone: string; access_notes: string; notes: string; archived: 0|1; created_at: string }`.
- Routes: `GET /api/houses?archived=1` (default lists non-archived, sorted by name, case-insensitive) → `House[]`; `POST /api/houses` → 201 `House`; `GET /api/houses/:id` → `House` or 404; `PATCH /api/houses/:id` (any subset of editable fields, plus `archived`) → `House`; no DELETE route.
- Routes: `GET /api/settings` → `{ timezone: string }`; `PUT /api/settings { timezone }` → 400 unless `Intl.supportedValuesOf('timeZone')` includes it (or a `new Intl.DateTimeFormat` with it doesn't throw).
- Produces: `getTimezone(db: D1Database): Promise<string>` in `src/routes/settings.ts` for later tasks.

- [ ] **Step 1: Write failing tests:** create → 201 with trimmed name; empty name → 400; list sorted by name; patch updates only given fields; archiving hides from the default list and shows with `?archived=1`; unknown id → 404; settings default `America/New_York`, `PUT` `Europe/London` round-trips, `PUT` `Mars/Base` → 400.
- [ ] **Step 2: Run `npx vitest run test/houses.test.ts`** — expected: FAIL.
- [ ] **Step 3: Implement both routers.** Strings capped at 2000 chars (400 beyond).
- [ ] **Step 4: Run `npx vitest run`** — expected: all PASS.
- [ ] **Step 5: Commit** `"Add houses and settings API"`.

### Task 4: Time entries, clock in/out, totals, photos

**Files:**
- Create: `src/routes/entries.ts`
- Modify: `src/app.ts`
- Test: `test/entries.test.ts`

**Interfaces:**
- Consumes: `getTimezone`, `weekStart`, `monthStart`, `utcToLocalDate`.
- Produces: `type Entry = { id: number; house_id: number; start_at: string; end_at: string | null; note: string; minutes: number | null; photos: { id: number; url: string }[] }` (`url` = `/api/photos/:id`).
- Routes:
  - `POST /api/houses/:id/clock-in` → 201 `Entry`; 409 `{ error: 'already_clocked_in', entry_id, house_id, house_name }` if any entry has `end_at IS NULL`; 400 for archived house.
  - `POST /api/entries/:id/clock-out { note? }` → `Entry` (sets `end_at = now`); 409 if already closed.
  - `GET /api/entries/open` → `Entry & { house_name }` or `null`.
  - `POST /api/houses/:id/entries { start_at, end_at, note }` (manual) → 201.
  - `PATCH /api/entries/:id { start_at?, end_at?, note? }`; `DELETE /api/entries/:id` (also deletes R2 objects).
  - `GET /api/houses/:id/entries?limit=50&before=<iso>` → `{ entries: Entry[], totals: { week_minutes: number, month_minutes: number } }`; newest first; totals count closed entries whose local start date is in the current local week (Mon) / month.
  - `POST /api/entries/:id/photos` (multipart field `file`) → 201 `{ id, url }`; only `image/jpeg|png|heic|webp`, ≤ 10 MB else 400/413. R2 key `entries/<entryId>/<uuid>`.
  - `GET /api/photos/:id` → streams the object with its content type, `cache-control: private, max-age=31536000`; `DELETE /api/photos/:id`.
- Validation: `end_at` must be after `start_at` → else 400 `{ error: 'end_before_start' }`; timestamps must parse as ISO.

- [ ] **Step 1: Write failing tests:** clock-in then clock-out yields `minutes ≥ 0` and note saved; second clock-in (even at another house) → 409 with that house's name; clock-out twice → 409; manual entry with end before start → 400; PATCH end before start → 400; totals: two entries this week (60 + 30 min) and one last month (45) → `week_minutes: 90`, month total excludes last month; photo upload of a small PNG → served back with `content-type: image/png`; upload `text/plain` → 400; deleting the entry removes the R2 object (`env.PHOTOS.get(key)` is null). Totals use explicit timestamps plus the `x-test-now` header (see `src/clock.ts`, Task 5 — create it in this task if Task 5 has not run) so the test is date-independent.
- [ ] **Step 2: Run `npx vitest run test/entries.test.ts`** — expected: FAIL.
- [ ] **Step 3: Implement `src/routes/entries.ts`.** Clock-in uses `INSERT ... SELECT ... WHERE NOT EXISTS (SELECT 1 FROM time_entries WHERE end_at IS NULL)` so two quick taps can't both succeed.
- [ ] **Step 4: Run `npx vitest run`** — expected: all PASS.
- [ ] **Step 5: Commit** `"Add time entries, clock in/out, totals, and photos"`.

### Task 5: Calendar items, occurrences, today view

**Files:**
- Create: `src/routes/tasks.ts`
- Modify: `src/app.ts`
- Test: `test/tasks.test.ts`

**Interfaces:**
- Consumes: everything in `src/time.ts`, `getTimezone`.
- Produces: `type Task = Schedule & { id: number; house_id: number; title: string; notes: string; remind: Remind; active: 0|1 }`; `type Occ = { id: number | null; task_id: number; house_id: number; house_name: string; title: string; due_date: string; due_at: string; done_at: string | null; overdue: boolean; projected: boolean }`.
- Produces: `openNextOccurrence(db: D1Database, task: Task, afterLocalDate: string | null, tz: string): Promise<void>` — inserts the open row (`after = null` → `firstDueDate(task, today)`), filling `due_at` and `remind_at` via `localToUtc`/`remindAt`; uses `INSERT OR IGNORE`.
- Routes:
  - `GET /api/tasks?house_id=` → `Task[]`; `POST /api/tasks` → 201 (creates open occurrence); `PATCH /api/tasks/:id` (schedule fields change → replace open occurrence; `active: 0` deletes open occurrence); `DELETE /api/tasks/:id`.
  - `POST /api/occurrences/:id/done` → `{ done: Occ, next: Occ | null }` (next per the occurrence rule); 409 if already done. `POST /api/occurrences/:id/undo` → clears `done_at` and deletes the next open row if it has not been reminded or done.
  - `GET /api/calendar?from=YYYY-MM-DD&to=YYYY-MM-DD` (max 62 days, else 400) → `Occ[]` sorted by `due_at`: stored rows (open and done) in range plus projected dates after each task's open occurrence (`projected: true, id: null`), active tasks only.
  - `GET /api/today` → `{ open_entry: (Entry & {house_name}) | null, overdue: Occ[], today: Occ[], houses: { house: House, next: Occ | null }[] }` — `overdue` = open rows with `due_at < now` and `due_date < today_local`, plus earlier-today items past due go in `today` with `overdue: true`; `houses` excludes archived, sorted by soonest next.

- [ ] **Step 1: Write failing tests:** create an every-2-days task starting today → one open occurrence due today at its local time; mark done → next due today+2; mark done again late (fake "today" = due+5) → next is the first scheduled date after today, not in the past; one-off done → `next: null`; calendar for 14 days shows stored + projected dates, no duplicates of the open date; editing the time of day moves the open occurrence's `due_at`; an open occurrence from 3 days ago appears in `/api/today` `overdue` and stays until done; archived house's tasks not listed in `houses`; calendar range of 90 days → 400. Tests control "now" through `src/clock.ts`: `nowIso(c: Context): string` returns the `x-test-now` request header only when `c.env.TEST_MODE === '1'` (set solely in `vitest.config.ts` bindings), else `new Date().toISOString()`. All routes read time through it; `sendReminders` takes `nowIso` as a parameter (Task 6). Add `TEST_MODE?: string` to `Env`.
- [ ] **Step 2: Run `npx vitest run test/tasks.test.ts`** — expected: FAIL.
- [ ] **Step 3: Implement `src/routes/tasks.ts`.**
- [ ] **Step 4: Run `npx vitest run`** — expected: all PASS.
- [ ] **Step 5: Commit** `"Add calendar items, occurrences, and today view"`.

### Task 6: Push subscriptions and the reminder cron

**Files:**
- Create: `src/push.ts`, `scripts/gen-vapid.mjs`
- Modify: `src/app.ts`, `src/index.ts`
- Test: `test/push.test.ts`

**Interfaces:**
- Consumes: `@block65/webcrypto-web-push` (`buildPushPayload(message, subscription, vapid)` returns a `RequestInit`-like object for `fetch(subscription.endpoint, payload)`), `nowIso` from `src/clock.ts` (Task 5).
- Routes: `GET /api/push/key` → `{ publicKey: env.VAPID_PUBLIC_KEY }` (no auth); `POST /api/push/subscribe { endpoint, keys: { p256dh, auth } }` → upsert, 201; `POST /api/push/unsubscribe { endpoint }`; `POST /api/push/test` → sends "Notifications are working" to all subscriptions, returns `{ sent: number }`.
- Produces: `sendReminders(env: Env, nowIso: string): Promise<{ sent: number; removed: number }>`; `scheduled` in `src/index.ts` calls it via `ctx.waitUntil`.
- Claim step (prevents double sends): `UPDATE occurrences SET reminded_at = ? WHERE id IN (SELECT o.id FROM occurrences o JOIN tasks t ON t.id = o.task_id WHERE o.done_at IS NULL AND o.reminded_at IS NULL AND o.remind_at <= ? AND t.active = 1 LIMIT 50) RETURNING id` — only claimed ids are sent. If there are zero subscriptions, claim nothing (so reminders wait until he subscribes — Review Focus 5).
- Message: `data` = JSON `{ title: "<House name>: <task title>", body: "Due <h:mm a> today" | "Due tomorrow <h:mm a>" | "Overdue since <date>", url: "/#/house/<id>" }`, `options.ttl = 86400`, `urgency: 'high'`.
- Response handling: 201/2xx ok; 404 or 410 → delete that subscription; other failures logged, not retried.
- `scripts/gen-vapid.mjs` prints a fresh VAPID key pair in the format the library's `VapidKeys` expects (check `dist/lib/vapid.js` for the expected encoding) for `wrangler secret put`.

- [ ] **Step 1: Write failing tests** using `fetchMock` from `cloudflare:test` (or stubbing `globalThis.fetch`) for push endpoints `https://web.push.apple.com/...`: a due reminder is sent once; calling `sendReminders` twice concurrently (`Promise.all`) sends exactly once; a reminder for a done occurrence is not sent; subscription A returning 410 is deleted while B still gets its push (`{ sent: 1, removed: 1 }`); with zero subscriptions nothing is claimed, and after subscribing the next run sends it; `/api/push/key` works without login. Generate real P-256 test subscription keys in the test with `crypto.subtle` so encryption runs for real.
- [ ] **Step 2: Run `npx vitest run test/push.test.ts`** — expected: FAIL.
- [ ] **Step 3: Implement `src/push.ts` and wire `scheduled`.**
- [ ] **Step 4: Run `npx vitest run`** — expected: all PASS.
- [ ] **Step 5: Commit** `"Add web push subscriptions and reminder cron"`.

### Task 7: Front-end shell, login, PWA plumbing

**Files:**
- Create: `vite.config.ts`, `web/index.html`, `web/main.ts`, `web/api.ts`, `web/router.ts`, `web/ui.ts`, `web/styles.css`, `web/screens/login.ts`, `web/public/manifest.webmanifest`, `web/public/sw.js`, `scripts/make-icons.mjs`, `web/public/icons/icon-192.png`, `icon-512.png`, `apple-touch-icon.png` (180)
- Modify: `package.json` scripts: `"build": "vite build"`, `"dev": "vite build && wrangler dev"`, `"test": "vitest run"`, `"deploy": "vite build && wrangler deploy"`
- Test: `test/web-router.test.ts` (pure router parsing)

**Interfaces:**
- Produces: `api<T>(path: string, init?: RequestInit & { json?: unknown }): Promise<T>` in `web/api.ts` — sends JSON, throws `ApiError { status, body }`; on 401 navigates to `#/login`.
- Produces: `route(hash: string): { name: string; params: Record<string,string> }` in `web/router.ts` for patterns `#/`, `#/login`, `#/houses`, `#/house/:id`, `#/house/:id/edit`, `#/house/new`, `#/entry/:id`, `#/calendar`, `#/task/new?house=:id`, `#/task/:id`, `#/settings`; unknown → `home`.
- Produces: `type Screen = (root: HTMLElement, params: Record<string,string>) => Promise<void> | void`; `web/ui.ts` exports `h(tag, attrs, ...children)` DOM helper, `toast(msg)`, `fmtMinutes(n): string` ("1 h 25 m"), `fmtTime(iso, tz)`, `fmtDate(iso|date, tz)`, and a bottom tab bar (Home, Houses, Calendar, Settings).
- Manifest: `name: "House Watch"`, `short_name: "House Watch"`, `display: "standalone"`, `start_url: "/"`, `theme_color` and `background_color` set, icons 192/512. `index.html` includes `apple-touch-icon`, `apple-mobile-web-app-capable`, viewport with `viewport-fit=cover`.
- `sw.js`: caches the app shell on install (network-first for `/api/*`, never cache API POSTs); `push` → `showNotification(title, { body, data: { url }, tag: url })`; `notificationclick` → focus an open window and navigate to `data.url`, else `clients.openWindow`.
- Icons: `make-icons.mjs` draws a simple house glyph on a solid color into PNGs using only Node built-ins (`zlib` + manual PNG chunks); commit the generated PNGs.

- [ ] **Step 1: Write failing router tests:** `route('#/house/12')` → `{ name: 'house', params: { id: '12' } }`; `route('#/task/new?house=3')` → `{ name: 'task-new', params: { house: '3' } }`; `route('#/nope')` → `{ name: 'home', params: {} }`.
- [ ] **Step 2: Run `npx vitest run test/web-router.test.ts`** — expected: FAIL.
- [ ] **Step 3: Implement the shell, login screen (single password field, "Sign in" button, error text "Wrong password"), manifest, service worker registration, icons.**
- [ ] **Step 4: Run `npx vitest run && npm run build`** — expected: tests PASS; `dist/client/index.html`, `sw.js`, `manifest.webmanifest`, icons present.
- [ ] **Step 5: Commit** `"Add front-end shell, login, and PWA plumbing"`.

### Task 8: Home, houses, house detail, clock and work log screens

**Files:**
- Create: `web/screens/home.ts`, `web/screens/houses.ts`, `web/screens/house.ts`, `web/screens/house-form.ts`, `web/screens/entry-form.ts`, `web/photo.ts`
- Test: `test/web-photo.test.ts` (sizing math only)

**Interfaces:**
- Consumes: Task 3–5 routes; `web/ui.ts` helpers.
- Produces: `fitWithin(w: number, h: number, max: number): { w: number; h: number }` and `shrinkImage(file: File, max = 1600, quality = 0.8): Promise<Blob>` (canvas → JPEG) in `web/photo.ts`.
- Screens:
  - **Home:** a running-timer banner if clocked in ("Clocked in at <house> · 1 h 12 m" + "Clock out" button, live-updating each 30 s); "Overdue" section (red) then "Today" section — each row: house, title, time, a "Done" button (with undo toast for 5 s); then houses with their next due item. Empty state explains adding a house.
  - **Houses:** list + "Add house"; toggle "Show archived".
  - **House:** name/address (address opens Apple Maps via `https://maps.apple.com/?q=`), owner name with `tel:` link, access notes in a highlighted box, notes; big "Clock in" / "Clock out" button (clock-out opens a sheet with a "What did you do?" textarea and "Add photo" input `accept="image/*" capture="environment"`); totals ("This week 3 h 20 m · This month 11 h 5 m"); upcoming items (next 5 from calendar) with "Add reminder"; work log (date, time range, duration, note, photo thumbnails) with "Load more"; "Add past visit"; "Edit" and "Archive".
  - **House form:** fields from `House`; name required.
  - **Entry form:** date, start time, end time, note, photos (add/remove); shows the server's `end_before_start` error as "End time must be after start time".
  - Clock-in 409 shows "You're still clocked in at <house_name>" with a button to go there.

- [ ] **Step 1: Write failing test:** `fitWithin(4032, 3024, 1600)` → `{ w: 1600, h: 1200 }`; `fitWithin(800, 600, 1600)` → `{ w: 800, h: 600 }`.
- [ ] **Step 2: Run `npx vitest run test/web-photo.test.ts`** — expected: FAIL.
- [ ] **Step 3: Implement the screens.**
- [ ] **Step 4: Run `npx vitest run && npm run build`** — expected: PASS and build succeeds.
- [ ] **Step 5: Commit** `"Add home, houses, house detail, clock and work log screens"`.

### Task 9: Calendar, reminder form, settings and notification setup

**Files:**
- Create: `web/screens/calendar.ts`, `web/screens/task-form.ts`, `web/screens/settings.ts`, `web/push-client.ts`
- Test: `test/web-calendar.test.ts`

**Interfaces:**
- Consumes: Task 5–6 routes.
- Produces: `monthGrid(year: number, month: number): string[][]` (6 rows × 7 cols of `YYYY-MM-DD`, weeks start Monday) in `web/screens/calendar.ts`; `enablePush(): Promise<'granted'|'denied'|'unsupported'|'needs-install'>` in `web/push-client.ts` (`needs-install` when `navigator.standalone !== true` on iOS and `PushManager` is missing).
- Screens:
  - **Calendar:** month grid with a dot per day that has items (red if any overdue), prev/next month; tapping a day shows that day's agenda below; "Agenda" toggle shows the next 14 days as a list. Projected items look slightly faded. "+" adds an item.
  - **Item form:** house (select), title, notes, date, time, repeat (`Doesn't repeat` / `Every N days` / `Weekly on…` with weekday chips / `Monthly on day X`), reminder (`No reminder` / `At the time` / `1 hour before` / `Morning of (8:00)` / `Day before (6 pm)`); delete and pause (active toggle) on edit.
  - **Settings:** time zone select (prefilled from the browser's zone on first visit if setting is still default and differs — ask, don't silently change); "Turn on notifications" button → `enablePush()` → subscribe with `applicationServerKey` from `/api/push/key`; "Send test notification"; if `needs-install`, show steps: "In Safari tap Share → Add to Home Screen, then open House Watch from your Home Screen and come back here"; "Sign out".

- [ ] **Step 1: Write failing test:** `monthGrid(2026, 12)` first cell `'2026-11-30'`, last cell `'2027-01-10'`, 6 rows of 7.
- [ ] **Step 2: Run `npx vitest run test/web-calendar.test.ts`** — expected: FAIL.
- [ ] **Step 3: Implement the screens and push client.**
- [ ] **Step 4: Run `npx vitest run && npm run build`** — expected: PASS and build succeeds.
- [ ] **Step 5: Commit** `"Add calendar, reminder form, and notification settings"`.

### Task 10: End-to-end smoke test and README

**Files:**
- Create: `e2e/smoke.spec.ts`, `playwright.config.ts`, `README.md`
- Modify: `package.json` (`"e2e": "playwright test --trace off"`, `"db:local": "wrangler d1 migrations apply house-watch --local"`)

**Interfaces:**
- Consumes: the whole app via `npm run build && wrangler dev --port 8788` with a local `.dev.vars` (`APP_PASSWORD=e2e-pass`, test session secret, VAPID keys from `scripts/gen-vapid.mjs`). Use the preinstalled Playwright (`require('playwright')` works globally; `@playwright/test` from npm must match — if versions conflict, launch with `executablePath: '/opt/pw-browsers/chromium'`).

- [ ] **Step 1: Write `e2e/smoke.spec.ts`** at iPhone 13 viewport (`devices['iPhone 13']`, Chromium): sign in with `e2e-pass` → add house "Smith Cottage" → clock in → clock out with note "Watered plants" → work log shows the note and a duration → add item "Check mail", weekly Mon+Thu, morning reminder → it appears on the Calendar → mark the today/overdue item done from Home if present. Assert no console errors.
- [ ] **Step 2: Run `npm run e2e`** — expected: PASS. Take screenshots of Home, House and Calendar at deviceScaleFactor 2 into `docs/screenshots/` for the user.
- [ ] **Step 3: Write `README.md`:** what it is; local dev (`npm i --legacy-peer-deps`, `.dev.vars`, `npm run db:local`, `npm run dev`); deploy (free Cloudflare account → `npx wrangler login` → `wrangler d1 create house-watch` and paste the id into `wrangler.jsonc` → `wrangler r2 bucket create house-watch-photos` → `wrangler d1 migrations apply house-watch --remote` → `wrangler secret put` for `APP_PASSWORD`, `SESSION_SECRET`, `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` (`mailto:` address of the owner) → `npm run deploy`); install on iPhone (Safari → Share → Add to Home Screen → open it → Settings → Turn on notifications → Send test notification); free-tier limits in one paragraph.
- [ ] **Step 4: Run `npx vitest run && npm run build && npm run e2e`** — expected: all PASS.
- [ ] **Step 5: Commit** `"Add end-to-end smoke test and README"`.
