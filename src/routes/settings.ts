import { Hono } from "hono";
import type { AppEnv } from "../env";
import { body, fail } from "../http";
import { isValidTimeZone } from "../time";
import { nowIso } from "../clock";
import { recomputeOpen } from "./tasks";

export const DEFAULT_TZ = "America/New_York";
export const DEFAULT_RATE_CENTS = 3000;
export const MAX_RATE_CENTS = 100_000;

async function getSetting(db: D1Database, key: string): Promise<string | null> {
  const row = await db.prepare("SELECT value FROM settings WHERE key = ?").bind(key).first<{ value: string }>();
  return row?.value ?? null;
}

async function putSetting(db: D1Database, key: string, value: string) {
  await db.prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
    .bind(key, value).run();
}

export async function getTimezone(db: D1Database): Promise<string> {
  return (await getSetting(db, "timezone")) ?? DEFAULT_TZ;
}

/** The price of one check-in, in cents. */
export async function getRateCents(db: D1Database): Promise<number> {
  const v = await getSetting(db, "rate_cents");
  return v === null ? DEFAULT_RATE_CENTS : Number(v);
}

const settings = new Hono<AppEnv>();

const current = async (db: D1Database) => ({ timezone: await getTimezone(db), rate_cents: await getRateCents(db) });

settings.get("/", async (c) => c.json(await current(c.env.DB)));

settings.put("/", async (c) => {
  const b = await body(c.req);
  const tz = b.timezone;
  const rate = b.rate_cents;
  if (tz !== undefined && (typeof tz !== "string" || !tz || !isValidTimeZone(tz))) fail(400, "invalid_timezone");
  if (rate !== undefined && (typeof rate !== "number" || !Number.isInteger(rate) || rate < 0 || rate > MAX_RATE_CENTS)) fail(400, "invalid_rate");
  if (rate !== undefined) await putSetting(c.env.DB, "rate_cents", String(rate));
  if (tz !== undefined) {
    await putSetting(c.env.DB, "timezone", tz as string);
    await recomputeOpen(c.env.DB, tz as string, nowIso(c));
  }
  return c.json(await current(c.env.DB));
});

export default settings;
