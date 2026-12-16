import { Hono } from "hono";
import type { AppEnv } from "../env";
import { body, fail } from "../http";
import { isValidTimeZone } from "../time";
import { nowIso } from "../clock";
import { recomputeOpen } from "./tasks";

export const DEFAULT_TZ = "America/New_York";

export async function getTimezone(db: D1Database): Promise<string> {
  const row = await db.prepare("SELECT value FROM settings WHERE key = 'timezone'").first<{ value: string }>();
  return row?.value ?? DEFAULT_TZ;
}

const settings = new Hono<AppEnv>();

settings.get("/", async (c) => c.json({ timezone: await getTimezone(c.env.DB) }));

settings.put("/", async (c) => {
  const b = await body(c.req);
  const tz = b.timezone;
  if (typeof tz !== "string" || !tz || !isValidTimeZone(tz)) fail(400, "invalid_timezone");
  await c.env.DB.prepare("INSERT INTO settings (key, value) VALUES ('timezone', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
    .bind(tz).run();
  await recomputeOpen(c.env.DB, tz, nowIso(c));
  return c.json({ timezone: tz });
});

export default settings;
