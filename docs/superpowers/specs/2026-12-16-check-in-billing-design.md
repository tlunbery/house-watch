# Check-in billing — Design

## Intent
Replace clock in/out time tracking with a one-tap **Check in** that charges a flat fee (default $30),
so he can see what each homeowner owes without working it out. Approved by the user 2026-12-16.

## Goals
- House page: one big **Check in · $30** button (no clock-out, no timer). Toast "Checked in · $30 added" with **Undo**.
  He can add a note/photos to the check-in afterwards (edit the visit).
- Each check-in stores the price it was charged at; changing the price later never rewrites history.
- Price editable in Settings (default $30.00).
- **Mark paid** per house: records a payment equal to what is currently owed; Owed returns to $0.
  A payment can be removed (undo) from the work log.
- House totals: **Owed** (check-ins − payments), **This month** (check-ins this local month), **All time** (all check-ins).
- Today screen: card with all-houses **Owed** and **This month**; each house row shows its own Owed.
- Work log lists check-ins (date, time, amount, note, photos) and payments ("Paid $240 · Dec 20"), newest first.
- "Add past visit" becomes "Add past check-in" (date, time, note; amount defaults to current price, editable).
- Every check-in counts, including several on one day.
- **Miscellaneous expenses** (added by user request, same day): on a house, "Add expense" with description, amount and date
  (default today). Expenses are billed to the homeowner: they add to Owed, This month and All time, show in the work log
  ("Expense · Light bulbs · $12"), can be edited/removed, and are cleared by Mark paid. (Claude's reading: reimbursable
  costs he paid on the owner's behalf.)

## Non-goals
Receipt photos for expenses, invoices, per-house prices, partial payments, payment methods, hours tracking.

## Anti-goals
- A total that silently changes when the price changes.
- Losing money owed by archiving a house (archived houses still count in all-houses totals).

## Approaches
1. **Check-ins as time entries with an amount + a payments table (chosen, Claude's call):** reuse visits,
   notes and photos; add `amount_cents`; payments are their own rows. Owed = sum − payments. Small change, keeps history.
2. A per-house "balance" number updated on check-in/payment — simpler reads, but drifts on undo/edit and loses history.
3. Separate check-ins table — duplicates notes/photos plumbing for no gain.

## Builder's calls
- Money in integer cents. Display "$30" for whole dollars, "$30.50" otherwise.
- New check-ins store `end_at = start_at` (no open entries); clock-in/out routes and the running-timer UI are removed.
- Existing visits (none in production) get `amount_cents` = 0 by migration.
- Mark paid with $0 owed is refused (400).
