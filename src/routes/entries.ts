import { Hono } from "hono";
import type { AppEnv } from "../env";
import { body, fail, id, isoOrFail, str } from "../http";
import { nowIso } from "../clock";
import { getHouse } from "./houses";
import { getTimezone } from "./settings";
import { addDays, localToUtc, monthStart, utcToLocalDate, weekStart } from "../time";

type EntryRow = { id: number; house_id: number; start_at: string; end_at: string | null; note: string; created_at: string };
export type Entry = Omit<EntryRow, "created_at"> & { minutes: number | null; photos: { id: number; url: string }[] };

const IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/heic", "image/heif", "image/webp"]);
const MAX_PHOTO = 10 * 1024 * 1024;

function minutes(start: string, end: string | null): number | null {
  return end ? Math.round((Date.parse(end) - Date.parse(start)) / 60_000) : null;
}

async function withPhotos(db: D1Database, rows: EntryRow[]): Promise<Entry[]> {
  if (!rows.length) return [];
  const ids = rows.map((r) => r.id);
  const { results } = await db
    .prepare(`SELECT id, entry_id FROM photos WHERE entry_id IN (${ids.map(() => "?").join(",")}) ORDER BY id`)
    .bind(...ids).all<{ id: number; entry_id: number }>();
  return rows.map((r) => ({
    id: r.id, house_id: r.house_id, start_at: r.start_at, end_at: r.end_at, note: r.note,
    minutes: minutes(r.start_at, r.end_at),
    photos: results.filter((p) => p.entry_id === r.id).map((p) => ({ id: p.id, url: `/api/photos/${p.id}` })),
  }));
}

async function getEntry(db: D1Database, entryId: number): Promise<Entry> {
  const row = await db.prepare("SELECT * FROM time_entries WHERE id = ?").bind(entryId).first<EntryRow>();
  if (!row) fail(404, "not_found");
  return (await withPhotos(db, [row]))[0];
}

export async function getOpenEntry(db: D1Database): Promise<(Entry & { house_name: string }) | null> {
  const row = await db
    .prepare("SELECT e.*, h.name AS house_name FROM time_entries e JOIN houses h ON h.id = e.house_id WHERE e.end_at IS NULL ORDER BY e.start_at DESC LIMIT 1")
    .first<EntryRow & { house_name: string }>();
  if (!row) return null;
  return { ...(await withPhotos(db, [row]))[0], house_name: row.house_name };
}

function checkOrder(start: string, end: string | null) {
  if (end && Date.parse(end) <= Date.parse(start)) fail(400, "end_before_start");
}

const entries = new Hono<AppEnv>();

entries.post("/houses/:id/clock-in", async (c) => {
  const houseId = id(c.req.param("id"));
  const house = await getHouse(c.env.DB, houseId);
  if (!house) fail(404, "not_found");
  if (house.archived) fail(400, "house_archived");
  const now = nowIso(c);
  // Conditional insert: two quick taps can never both open an entry.
  const row = await c.env.DB.prepare(
    `INSERT INTO time_entries (house_id, start_at, note, created_at)
     SELECT ?, ?, '', ? WHERE NOT EXISTS (SELECT 1 FROM time_entries WHERE end_at IS NULL) RETURNING id`,
  ).bind(houseId, now, now).first<{ id: number }>();
  if (!row) {
    const open = await getOpenEntry(c.env.DB);
    fail(409, "already_clocked_in", { entry_id: open?.id, house_id: open?.house_id, house_name: open?.house_name });
  }
  return c.json(await getEntry(c.env.DB, row.id), 201);
});

entries.get("/entries/open", async (c) => c.json(await getOpenEntry(c.env.DB)));

entries.get("/entries/:id", async (c) => c.json(await getEntry(c.env.DB, id(c.req.param("id")))));

entries.post("/entries/:id/clock-out", async (c) => {
  const entryId = id(c.req.param("id"));
  const e = await getEntry(c.env.DB, entryId);
  if (e.end_at) fail(409, "already_clocked_out");
  const b = await c.req.json<Record<string, unknown>>().catch(() => ({}));
  const note = str(b, "note") ?? e.note;
  let end = nowIso(c);
  if (Date.parse(end) <= Date.parse(e.start_at)) end = new Date(Date.parse(e.start_at) + 60_000).toISOString();
  await c.env.DB.prepare("UPDATE time_entries SET end_at = ?, note = ? WHERE id = ? AND end_at IS NULL").bind(end, note, entryId).run();
  return c.json(await getEntry(c.env.DB, entryId));
});

entries.post("/houses/:id/entries", async (c) => {
  const houseId = id(c.req.param("id"));
  if (!(await getHouse(c.env.DB, houseId))) fail(404, "not_found");
  const b = await body(c.req);
  const start = isoOrFail(b.start_at, "start_at");
  const end = isoOrFail(b.end_at, "end_at");
  checkOrder(start, end);
  const row = await c.env.DB.prepare("INSERT INTO time_entries (house_id, start_at, end_at, note, created_at) VALUES (?, ?, ?, ?, ?) RETURNING id")
    .bind(houseId, start, end, str(b, "note") ?? "", nowIso(c)).first<{ id: number }>();
  return c.json(await getEntry(c.env.DB, row!.id), 201);
});

entries.patch("/entries/:id", async (c) => {
  const entryId = id(c.req.param("id"));
  const e = await getEntry(c.env.DB, entryId);
  const b = await body(c.req);
  const start = b.start_at !== undefined ? isoOrFail(b.start_at, "start_at") : e.start_at;
  const end = b.end_at !== undefined ? (b.end_at === null ? null : isoOrFail(b.end_at, "end_at")) : e.end_at;
  checkOrder(start, end);
  if (end === null && e.end_at !== null) {
    const open = await getOpenEntry(c.env.DB);
    if (open) fail(409, "already_clocked_in", { entry_id: open.id, house_id: open.house_id, house_name: open.house_name });
  }
  await c.env.DB.prepare("UPDATE time_entries SET start_at = ?, end_at = ?, note = ? WHERE id = ?")
    .bind(start, end, str(b, "note") ?? e.note, entryId).run();
  return c.json(await getEntry(c.env.DB, entryId));
});

entries.delete("/entries/:id", async (c) => {
  const entryId = id(c.req.param("id"));
  await getEntry(c.env.DB, entryId);
  const { results } = await c.env.DB.prepare("SELECT r2_key FROM photos WHERE entry_id = ?").bind(entryId).all<{ r2_key: string }>();
  if (results.length) await c.env.PHOTOS.delete(results.map((r) => r.r2_key));
  await c.env.DB.batch([
    c.env.DB.prepare("DELETE FROM photos WHERE entry_id = ?").bind(entryId),
    c.env.DB.prepare("DELETE FROM time_entries WHERE id = ?").bind(entryId),
  ]);
  return c.json({ ok: true });
});

entries.get("/houses/:id/entries", async (c) => {
  const houseId = id(c.req.param("id"));
  if (!(await getHouse(c.env.DB, houseId))) fail(404, "not_found");
  const limit = Math.min(200, Math.max(1, Number(c.req.query("limit")) || 50));
  const before = c.req.query("before");
  const beforeIso = before ? isoOrFail(before, "before") : "9999";
  const { results } = await c.env.DB.prepare("SELECT * FROM time_entries WHERE house_id = ? AND start_at < ? ORDER BY start_at DESC LIMIT ?")
    .bind(houseId, beforeIso, limit).all<EntryRow>();

  const tz = await getTimezone(c.env.DB);
  const today = utcToLocalDate(nowIso(c), tz);
  const week = weekStart(today);
  const month = monthStart(today);
  const since = localToUtc(addDays(week < month ? week : month, -1), "00:00", tz);
  const recent = await c.env.DB.prepare("SELECT start_at, end_at FROM time_entries WHERE house_id = ? AND end_at IS NOT NULL AND start_at >= ?")
    .bind(houseId, since).all<{ start_at: string; end_at: string }>();
  let week_minutes = 0;
  let month_minutes = 0;
  for (const r of recent.results) {
    const d = utcToLocalDate(r.start_at, tz);
    const m = minutes(r.start_at, r.end_at)!;
    if (d >= week && d <= today) week_minutes += m;
    if (d >= month && d <= today) month_minutes += m;
  }
  return c.json({ entries: await withPhotos(c.env.DB, results), totals: { week_minutes, month_minutes } });
});

entries.post("/entries/:id/photos", async (c) => {
  const entryId = id(c.req.param("id"));
  await getEntry(c.env.DB, entryId);
  const form = await c.req.formData().catch(() => null);
  const file = form?.get("file");
  if (!file || typeof file === "string") fail(400, "file_required");
  if (!IMAGE_TYPES.has(file.type)) fail(400, "not_an_image");
  if (file.size > MAX_PHOTO) fail(413, "too_large");
  const key = `entries/${entryId}/${crypto.randomUUID()}`;
  await c.env.PHOTOS.put(key, await file.arrayBuffer(), { httpMetadata: { contentType: file.type } });
  const row = await c.env.DB.prepare("INSERT INTO photos (entry_id, r2_key, content_type, created_at) VALUES (?, ?, ?, ?) RETURNING id")
    .bind(entryId, key, file.type, nowIso(c)).first<{ id: number }>();
  return c.json({ id: row!.id, url: `/api/photos/${row!.id}` }, 201);
});

entries.get("/photos/:id", async (c) => {
  const p = await c.env.DB.prepare("SELECT * FROM photos WHERE id = ?").bind(id(c.req.param("id"))).first<{ r2_key: string; content_type: string }>();
  if (!p) fail(404, "not_found");
  const obj = await c.env.PHOTOS.get(p.r2_key);
  if (!obj) fail(404, "not_found");
  return new Response(obj.body, { headers: { "content-type": p.content_type, "cache-control": "private, max-age=31536000" } });
});

entries.delete("/photos/:id", async (c) => {
  const photoId = id(c.req.param("id"));
  const p = await c.env.DB.prepare("SELECT r2_key FROM photos WHERE id = ?").bind(photoId).first<{ r2_key: string }>();
  if (!p) fail(404, "not_found");
  await c.env.PHOTOS.delete(p.r2_key);
  await c.env.DB.prepare("DELETE FROM photos WHERE id = ?").bind(photoId).run();
  return c.json({ ok: true });
});

export default entries;
