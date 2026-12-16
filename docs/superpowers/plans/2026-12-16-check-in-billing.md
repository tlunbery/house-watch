# Check-in Billing Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace clock in/out with a one-tap $30 check-in, add per-house "Mark paid", and show owed / this-month / all-time totals per house and across all houses.

**Architecture:** Check-ins are rows in `time_entries` with a new `amount_cents` column and `end_at = start_at`. Payments are rows in a new `payments` table. Totals are computed in SQL from those two tables. The front end swaps the clock UI for a check-in button, money totals and a Mark paid button.

**Tech Stack:** Existing: Cloudflare Worker (Hono) + D1, Vite vanilla TS, Vitest + `@cloudflare/vitest-plugin`, Playwright script `e2e/smoke.cjs`.

**Spec:** `docs/superpowers/specs/2026-12-16-check-in-billing-design.md`

## Global Constraints

- Money is integer cents everywhere (API fields end in `_cents`). Display: `$30` for whole dollars, `$30.50` otherwise.
- Default price 3000 cents; stored in `settings` key `rate_cents`. Each check-in stores the price at the time; changing the price never changes existing rows.
- Owed = sum(check-in amounts) + sum(expenses) − sum(payments) for the house. This month = check-ins + expenses whose local date is in the current local month (settings time zone). All time = all check-ins + all expenses.
- All-houses totals include archived houses.
- Mark paid with $0 (or less) owed → 400 `nothing_owed`.
- Every check-in counts, several per day included. No clock-out, no open entries, no timer.
- Follow existing patterns: `fail()`, `body()`, `str()`, `id()`, `nowIso(c)`, `getTimezone()`; tests use `api`/`apiJson` with the `now` option.

## Review Focus

1. **Price changed after check-ins:** existing check-ins keep their old amount; owed/all-time don't change (Task 1 test `price change does not rewrite history`).
2. **Undo after a payment:** deleting a check-in that was already paid can make owed negative; the UI must show "$0 owed" style correctly rather than "-$30" crashing — owed may be negative and displays as a credit "Credit $30" (Task 2 `fmtMoney` test + Task 1 test `owed can go negative after deleting a paid check-in`).
3. **Month boundary in local time:** a check-in at 11:30 PM local on the last day of the month counts in that month, not the next (Task 1 test `this month uses local time`).
4. **Double-tap check-in:** two check-ins are both recorded (spec: every time counts) and Undo removes exactly the one it names (Task 2 e2e).
5. **Payment removal:** deleting a payment restores owed (Task 1 test `deleting a payment restores owed`).

---

### Task 1: Server — check-ins, payments, price, totals

**Files:**
- Create: `migrations/0003_check_in_billing.sql`, `src/money.ts`
- Modify: `src/routes/entries.ts`, `src/routes/settings.ts`, `src/routes/tasks.ts` (today view), `test/entries.test.ts`, `test/tasks.test.ts`, `test/houses.test.ts`
- Test: `test/billing.test.ts`

**Interfaces:**
- Migration: `ALTER TABLE time_entries ADD COLUMN amount_cents INTEGER NOT NULL DEFAULT 0;` and `CREATE TABLE payments (id INTEGER PRIMARY KEY AUTOINCREMENT, house_id INTEGER NOT NULL REFERENCES houses(id), amount_cents INTEGER NOT NULL, paid_at TEXT NOT NULL, note TEXT NOT NULL DEFAULT '');` plus index on `payments(house_id)`; and `CREATE TABLE expenses (id INTEGER PRIMARY KEY AUTOINCREMENT, house_id INTEGER NOT NULL REFERENCES houses(id), description TEXT NOT NULL, amount_cents INTEGER NOT NULL, spent_at TEXT NOT NULL, created_at TEXT NOT NULL);` with index on `expenses(house_id)`.
- `src/money.ts`: `type Totals = { owed_cents: number; month_cents: number; all_time_cents: number }`; `houseTotals(db: D1Database, houseId: number | null, tz: string, nowIso: string): Promise<Totals>` (`null` = all houses).
- `settings.ts`: `getRateCents(db): Promise<number>` (default 3000). `GET /api/settings` → `{ timezone, rate_cents }`; `PUT` accepts either field; `rate_cents` must be an integer 0–100000 else 400 `invalid_rate`.
- Entry shape becomes `{ id, house_id, start_at, note, amount_cents, photos }` (drop `end_at` and `minutes` from responses).
- Routes:
  - `POST /api/houses/:id/check-in` → 201 Entry with `start_at = now`, `end_at = start_at`, `amount_cents = getRateCents()`; 400 for archived house.
  - `POST /api/houses/:id/entries { start_at, note?, amount_cents? }` (past check-in; amount defaults to current rate).
  - `PATCH /api/entries/:id { start_at?, note?, amount_cents? }`; `GET`/`DELETE` unchanged.
  - `GET /api/houses/:id/entries` → `{ entries: Entry[], payments: Payment[], totals: Totals }` where `Payment = { id, house_id, amount_cents, paid_at, note }`; payments newest first (all of them).
  - `POST /api/houses/:id/mark-paid` → 201 Payment for the current owed amount; 400 `nothing_owed` if owed ≤ 0.
  - `DELETE /api/payments/:id` → `{ ok: true }`.
  - `POST /api/houses/:id/expenses { description, amount_cents, spent_at? }` → 201 Expense (`spent_at` defaults to now; description required ≤200 chars; amount integer 1–10,000,000 else 400 `invalid_amount`). `PATCH /api/expenses/:id` (same fields), `DELETE /api/expenses/:id`.
  - `GET /api/houses/:id/entries` also returns `expenses: Expense[]` (`{ id, house_id, description, amount_cents, spent_at }`, newest first).
  - `GET /api/today` adds `totals: Totals` (all houses) and each `houses[]` row gains `owed_cents`. Drop `open_entry`.
  - Remove: `/clock-in`, `/clock-out`, `/entries/open`.

- [ ] **Step 1: Write failing tests in `test/billing.test.ts`** (NOW = `2026-12-16T15:00:00.000Z`, New York):

```ts
it("check-in charges the current price and adds to owed/month/all-time", ...)
  // check-in → 201 { amount_cents: 3000, start_at: NOW }; entries totals → { owed_cents: 3000, month_cents: 3000, all_time_cents: 3000 }
it("every check-in counts, even twice in a day", ...)            // two check-ins → owed 6000
it("price change does not rewrite history", ...)
  // check-in at 3000; PUT settings { rate_cents: 4500 }; check-in → 4500; totals all_time 7500; reset rate to 3000
it("mark paid zeroes owed and keeps month/all-time", ...)
  // 2 check-ins; mark-paid → 201 { amount_cents: 6000 }; totals { owed_cents: 0, month_cents: 6000, all_time_cents: 6000 }
it("mark paid with nothing owed is refused", ...)                // → 400 { error: "nothing_owed" }
it("deleting a payment restores owed", ...)                      // → owed back to 6000
it("owed can go negative after deleting a paid check-in", ...)   // pay 3000, delete check-in → owed_cents -3000
it("this month uses local time", ...)
  // past check-in start_at "2026-12-01T04:30:00Z" (Nov 30 11:30 PM NY) → not in December month_cents
it("past check-ins default to the current price; amount can be edited", ...)
it("today view has all-houses totals and per-house owed, archived houses included in totals", ...)
it("rejects a bad price", ...)                                   // rate_cents -1, 1.5, "x" → 400
it("expenses add to owed, month and all-time, and are cleared by mark paid", ...)
  // check-in 3000 + expense { description: "Light bulbs", amount_cents: 1250 } → owed 4250; mark-paid → payment 4250, owed 0
it("expenses can be edited and removed; bad expenses are refused", ...)  // empty description / amount 0 → 400
```

- [ ] **Step 2: Run `npx vitest run test/billing.test.ts`** — expected: FAIL (routes missing).
- [ ] **Step 3: Write the migration, `src/money.ts`, and route changes.** `houseTotals`: one query for sums of `time_entries.amount_cents` (all-time, and month via `start_at >= localToUtc(monthStart(today),'00:00',tz)`), one for sum of `payments.amount_cents`. Update `test/entries.test.ts` / `test/tasks.test.ts` / `test/houses.test.ts` for removed clock routes and `open_entry` (delete clock tests; keep photo, past-entry, ordering and validation tests, adapted).
- [ ] **Step 4: Run `npx vitest run && npm run -s typecheck`** — expected: all PASS (web typecheck may fail until Task 2 — Worker typecheck must pass).
- [ ] **Step 5: Commit** `"Server: check-ins with price, payments, and money totals"`.

### Task 2: Front end — Check in, money totals, Mark paid, price setting

**Files:**
- Modify: `web/api.ts`, `web/ui.ts`, `web/screens/home.ts`, `web/screens/house.ts`, `web/screens/entry-form.ts`, `web/screens/settings.ts`, `web/components.ts`, `e2e/smoke.cjs`, `README.md`
- Test: `test/web-money.test.ts`

**Interfaces:**
- Consumes: Task 1 routes and shapes.
- Produces: `fmtMoney(cents: number): string` in `web/ui.ts` — `3000 → "$30"`, `3050 → "$30.50"`, `0 → "$0"`, `123456 → "$1,234.56"`, `-3000 → "Credit $30"`.

Screens:
- **House:** big button `Check in · $30` (current price from settings). On tap → toast `Checked in · $30 added` with **Undo** (DELETE that entry). Three stat boxes: **Owed**, **This month**, **All time**. **Mark paid** button under them, shown when owed > 0; confirm dialog `Mark $60 paid by <house>?`. Work log merges check-ins (`Wed, Dec 16 · 10:00 AM · $30`, note, photos) and payments (`Paid $60 · Dec 20`, with a Remove button that confirms) newest first. "Add past visit" → "Add past check-in".
- **Today:** top card "All houses" with **Owed** and **This month**; house rows show `Owed $60` (or nothing when 0) beside the next item. Remove the running-timer banner.
- **Entry form:** fields Date, Time, Amount ($, numeric with 2 decimals), note, photos. No end time.
- **Settings:** "Price per check-in" field (dollars) saving `rate_cents`.
- **Expenses:** "Add expense" button on the house page opens a sheet (What for?, Amount $, Date) → toast "Expense added · $12.50". Log rows `Expense · Light bulbs · $12.50` (tap to edit/remove in the same sheet).

- [ ] **Step 1: Write failing `test/web-money.test.ts`** with the five `fmtMoney` cases above.
- [ ] **Step 2: Run `npx vitest run test/web-money.test.ts`** — expected: FAIL.
- [ ] **Step 3: Update e2e first** — replace clock steps with: check in → toast "Checked in · $30 added" → Owed `$30`; check in again → Owed `$60`; Undo → Owed `$30`; add past check-in → Owed `$60`, All time `$60`; Mark paid → Owed `$0`, log shows `Paid $60`; Today card shows All houses Owed `$0`, This month `$60`; Settings price → 45 → button reads `Check in · $45`; add expense "Light bulbs" $12.50 → Owed `$12.50` and log row `Expense · Light bulbs · $12.50`.
- [ ] **Step 4: Implement `fmtMoney` and the screens.**
- [ ] **Step 5: Run `npx vitest run && npm run -s typecheck && npm run e2e`** — expected: all PASS; screenshots refreshed.
- [ ] **Step 6: Commit** `"Front end: check-in button, money totals, Mark paid, price setting"`.
