import { Hono } from "hono";
import { buildPushPayload, type PushSubscription } from "@block65/webcrypto-web-push";
import type { AppEnv, Env } from "./env";
import { body, fail } from "./http";
import { nowIso } from "./clock";
import { getTimezone } from "./routes/settings";
import { addDays, utcToLocalDate, utcToLocalTime } from "./time";
import { rollAll } from "./routes/tasks";

type SubRow = { endpoint: string; p256dh: string; auth: string };
export type Notice = { title: string; body: string; url: string; tag?: string };
type DueRow = { id: number; due_at: string; due_date: string; title: string; house_id: number; house_name: string };

const CLAIM_BATCH = 50;
const MAX_ATTEMPTS = 10;

function vapid(env: Env) {
  return { subject: env.VAPID_SUBJECT, publicKey: env.VAPID_PUBLIC_KEY, privateKey: env.VAPID_PRIVATE_KEY };
}

/** Send one notice to every subscription. Expired ones (404/410) are deleted. */
async function deliver(env: Env, subs: SubRow[], notice: Notice): Promise<{ sent: number; removed: number; failed: number }> {
  let sent = 0;
  let removed = 0;
  let failed = 0;
  for (const s of subs) {
    const sub: PushSubscription = { endpoint: s.endpoint, expirationTime: null, keys: { p256dh: s.p256dh, auth: s.auth } };
    try {
      const payload = await buildPushPayload({ data: notice, options: { ttl: 86_400, urgency: "high" } }, sub, vapid(env));
      const res = await fetch(s.endpoint, payload);
      if (res.ok) sent++;
      else if (res.status === 404 || res.status === 410) {
        await env.DB.prepare("DELETE FROM push_subscriptions WHERE endpoint = ?").bind(s.endpoint).run();
        removed++;
      } else {
        failed++;
        console.error("push failed", res.status, await res.text().catch(() => ""));
      }
    } catch (err) {
      failed++;
      console.error("push error", err);
    }
  }
  return { sent, removed, failed };
}

function clock12(hhmm: string): string {
  const [h, m] = hhmm.split(":").map(Number);
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
}

function shortDate(date: string): string {
  return new Date(date + "T12:00:00Z").toLocaleDateString("en-US", { timeZone: "UTC", weekday: "short", month: "short", day: "numeric" });
}

export function describeDue(dueAt: string, dueDate: string, nowIsoStr: string, tz: string): string {
  const today = utcToLocalDate(nowIsoStr, tz);
  const time = clock12(utcToLocalTime(dueAt, tz));
  if (dueAt < nowIsoStr) return dueDate === today ? `Was due at ${time}` : `Overdue since ${shortDate(dueDate)}`;
  if (dueDate === today) return `Due ${time} today`;
  if (dueDate === addDays(today, 1)) return `Due tomorrow ${time}`;
  return `Due ${shortDate(dueDate)} ${time}`;
}

export function buildNotice(r: DueRow, now: string, tz: string): Notice {
  return {
    title: `${r.house_name}: ${r.title}`,
    body: describeDue(r.due_at, r.due_date, now, tz),
    url: `/#/house/${r.house_id}`,
    tag: `occ-${r.id}`, // one notification per reminder; several at one house must not replace each other
  };
}

/** Called by the cron every minute: keep repeating series moving, claim due reminders, push them. */
export async function sendReminders(env: Env, now: string): Promise<{ sent: number; removed: number }> {
  const tz = await getTimezone(env.DB);
  await rollAll(env.DB, tz, utcToLocalDate(now, tz));

  let live = (await env.DB.prepare("SELECT endpoint, p256dh, auth FROM push_subscriptions").all<SubRow>()).results;
  if (!live.length) return { sent: 0, removed: 0 }; // keep reminders pending until a device subscribes

  // Claim atomically: a concurrent run can never claim the same rows.
  const claimed = (await env.DB.prepare(
    `UPDATE occurrences SET reminded_at = ?1 WHERE id IN (
       SELECT o.id FROM occurrences o JOIN tasks t ON t.id = o.task_id JOIN houses h ON h.id = t.house_id
       WHERE o.done_at IS NULL AND o.reminded_at IS NULL AND o.remind_at IS NOT NULL AND o.remind_at <= ?1
         AND t.active = 1 AND h.archived = 0
       ORDER BY o.remind_at LIMIT ${CLAIM_BATCH}) AND reminded_at IS NULL
     RETURNING id`,
  ).bind(now).all<{ id: number }>()).results;
  if (!claimed.length) return { sent: 0, removed: 0 };

  const ids = claimed.map((r) => r.id);
  const rows = (await env.DB.prepare(
    `SELECT o.id, o.due_at, o.due_date, t.title, h.id AS house_id, h.name AS house_name
     FROM occurrences o JOIN tasks t ON t.id = o.task_id JOIN houses h ON h.id = t.house_id
     WHERE o.id IN (${ids.map(() => "?").join(",")}) ORDER BY o.due_at`,
  ).bind(...ids).all<DueRow>()).results;

  let sent = 0;
  let removed = 0;
  for (const r of rows) {
    const res = live.length ? await deliver(env, live, buildNotice(r, now, tz)) : { sent: 0, removed: 0, failed: 0 };
    sent += res.sent;
    removed += res.removed;
    if (res.removed) live = (await env.DB.prepare("SELECT endpoint, p256dh, auth FROM push_subscriptions").all<SubRow>()).results;
    if (res.sent === 0) {
      // Nobody got it (temporary failure, or every device was gone): release it for a later run,
      // up to MAX_ATTEMPTS times so a permanent misconfiguration doesn't retry forever.
      await env.DB.prepare(
        "UPDATE occurrences SET reminded_at = NULL, remind_attempts = remind_attempts + 1 WHERE id = ? AND remind_attempts < ?",
      ).bind(r.id, MAX_ATTEMPTS - 1).run();
    }
  }
  return { sent, removed };
}

const push = new Hono<AppEnv>();

push.get("/key", (c) => c.json({ publicKey: c.env.VAPID_PUBLIC_KEY }));

push.post("/subscribe", async (c) => {
  const b = await body(c.req);
  const keys = (b.keys ?? {}) as Record<string, unknown>;
  const endpoint = b.endpoint;
  if (typeof endpoint !== "string" || !endpoint.startsWith("https://") || endpoint.length > 1000) fail(400, "invalid_subscription");
  if (typeof keys.p256dh !== "string" || typeof keys.auth !== "string" || !keys.p256dh || !keys.auth) fail(400, "invalid_subscription");
  await c.env.DB.prepare(
    `INSERT INTO push_subscriptions (endpoint, p256dh, auth, created_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(endpoint) DO UPDATE SET p256dh = excluded.p256dh, auth = excluded.auth`,
  ).bind(endpoint, keys.p256dh, keys.auth, nowIso(c)).run();
  return c.json({ ok: true }, 201);
});

push.post("/unsubscribe", async (c) => {
  const b = await body(c.req);
  await c.env.DB.prepare("DELETE FROM push_subscriptions WHERE endpoint = ?").bind(String(b.endpoint ?? "")).run();
  return c.json({ ok: true });
});

push.post("/test", async (c) => {
  const subs = (await c.env.DB.prepare("SELECT endpoint, p256dh, auth FROM push_subscriptions").all<SubRow>()).results;
  const { sent } = await deliver(c.env, subs, { title: "House Watch", body: "Notifications are working", url: "/#/settings" });
  return c.json({ sent });
});

export default push;
