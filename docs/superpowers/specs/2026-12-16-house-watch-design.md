# House Watch — Design

## Intent
A private web app for one handyman/house-sitter, used on his iPhone. He looks after several
houses and needs one place to keep house details, log time and work at each, plan visits and
jobs on a calendar, and get phone notifications when something needs attention.
Single user. No client-facing views, invoices or sharing.

## Goals
- Houses: name, address, owner name + phone, access notes (gate code, key, alarm), general notes.
- Clock in / clock out per house (one big button). On clock-out, add a note of work done and
  optional photos. Entries can be added or corrected by hand.
- Work log per house: visits newest first, with hour totals for this week / this month.
- Calendar: month view + agenda list. Items belong to a house, are one-off or repeating
  (every N days, or chosen weekdays, weekly/monthly), with a time of day.
- Notifications: push alert at a chosen lead time per item (at time, 1 h before, morning of
  at 8:00, day before). Overdue items flagged red on the home screen until marked done.
- Home screen: today's to-dos across all houses + overdue, then each house with its next due item.
- Installable to the iPhone Home Screen (PWA); push works once installed (iOS 16.4+).

## Non-goals
Multiple users, client logins, invoicing/billing, native App Store app, offline editing
(read-only cache when offline is fine).

## Anti-goals
- Missed or late notifications (the whole point of reminders). Scheduling must run server-side
  on a reliable timer, not depend on the app being open or a free host waking up.
- Fiddly UI on a phone: big tap targets, minimal typing.
- Ongoing cost. Target: free hosting with no credit card.

## Approaches considered
1. **Cloudflare Workers + D1 (SQLite) + R2 (photos) + Cron Trigger** — free tier, always-on
   cron every minute for reminders, no card needed. Web Push implemented with WebCrypto.
   **Chosen (Claude's call):** free, reliable timer, one platform.
2. Node/Express + SQLite on a small VPS/Fly.io — simplest code, but costs a few $/month, and free
   hosts that sleep would miss reminder times.
3. Firebase (Firestore + Functions + FCM) — scheduled functions require the paid Blaze plan.

## Decided by the user
Web app (not native), only for him, the feature list above.

## Builder's calls (Claude's)
- Stack: TypeScript Worker (Hono router) serving a static PWA front end (vanilla TS + Vite,
  no heavy framework), D1 for data, R2 for photos, cron `* * * * *` for due reminders.
- Login: one password set as a Worker secret; long-lived signed session cookie.
- Times stored in UTC; user time zone stored in settings (default America/New_York, editable).
- Repeating items: the next occurrence is generated when the current one is marked done or
  passes; reminders sent once per occurrence (tracked to avoid duplicates).
- Deployment needs a Cloudflare account (free) owned by the user; deploy steps documented in README.
