import { Hono } from "hono";
import type { AppEnv } from "../env";
import { body, fail, id, isoOrFail, str } from "../http";
import { nowIso } from "../clock";
import { getHouse } from "./houses";
import { getRateCents, getTimezone } from "./settings";
import { houseTotals } from "../money";

type EntryRow = { id: number; house_id: number; start_at: string; note: string; amount_cents: number };
export type Entry = EntryRow & { photos: { id: number; url: string }[] };
type Payment = { id: number; house_id: number; amount_cents: number; paid_at: string; note: string };
type Expense = { id: number; house_id: number; description: string; amount_cents: number; spent_at: string };

const IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/heic", "image/heif", "image/webp"]);
const MAX_PHOTO = 10 * 1024 * 1024;
const MAX_EXPENSE_CENTS = 10_000_000;
const ENTRY_COLS = "id, house_id, start_at, note, amount_cents";
const EXPENSE_COLS = "id, house_id, description, amount_cents, spent_at";

async function withPhotos(db: D1Database, rows: EntryRow[]): Promise<Entry[]> {
  if (!rows.length) return [];
  const ids = rows.map((r) => r.id);
  const { results } = await db
    .prepare(`SELECT id, entry_id FROM photos WHERE entry_id IN (${ids.map(() => "?").join(",")}) ORDER BY id`)
    .bind(...ids).all<{ id: number; entry_id: number }>();
  return rows.map((r) => ({
    id: r.id, house_id: r.house_id, start_at: r.start_at, note: r.note, amount_cents: r.amount_cents,
    photos: results.filter((p) => p.entry_id === r.id).map((p) => ({ id: p.id, url: `/api/photos/${p.id}` })),
  }));
}

async function getEntry(db: D1Database, entryId: number): Promise<Entry> {
  const row = await db.prepare(`SELECT ${ENTRY_COLS} FROM time_entries WHERE id = ?`).bind(entryId).first<EntryRow>();
  if (!row) fail(404, "not_found");
  return (await withPhotos(db, [row]))[0];
}

async function getExpense(db: D1Database, expenseId: number): Promise<Expense> {
  const row = await db.prepare(`SELECT ${EXPENSE_COLS} FROM expenses WHERE id = ?`).bind(expenseId).first<Expense>();
  if (!row) fail(404, "not_found");
  return row;
}

/** Optional whole-cents field within [min, max]; undefined if absent. */
function cents(b: Record<string, unknown>, key: string, min: number, max: number, error: string): number | undefined {
  const v = b[key];
  if (v === undefined) return undefined;
  if (typeof v !== "number" || !Number.isInteger(v) || v < min || v > max) fail(400, error);
  return v;
}

async function requireHouse(db: D1Database, houseId: number) {
  const house = await getHouse(db, houseId);
  if (!house) fail(404, "not_found");
  return house;
}

const entries = new Hono<AppEnv>();

entries.post("/houses/:id/check-in", async (c) => {
  const houseId = id(c.req.param("id"));
  const house = await requireHouse(c.env.DB, houseId);
  if (house.archived) fail(400, "house_archived");
  const now = nowIso(c);
  const row = await c.env.DB.prepare(
    "INSERT INTO time_entries (house_id, start_at, end_at, note, amount_cents, created_at) VALUES (?, ?, ?, '', ?, ?) RETURNING id",
  ).bind(houseId, now, now, await getRateCents(c.env.DB), now).first<{ id: number }>();
  return c.json(await getEntry(c.env.DB, row!.id), 201);
});

entries.get("/entries/:id", async (c) => c.json(await getEntry(c.env.DB, id(c.req.param("id")))));

/** A past check-in. The price defaults to the current one. */
entries.post("/houses/:id/entries", async (c) => {
  const houseId = id(c.req.param("id"));
  await requireHouse(c.env.DB, houseId);
  const b = await body(c.req);
  const start = isoOrFail(b.start_at, "start_at");
  const amount = cents(b, "amount_cents", 0, MAX_EXPENSE_CENTS, "invalid_amount") ?? (await getRateCents(c.env.DB));
  const row = await c.env.DB.prepare(
    "INSERT INTO time_entries (house_id, start_at, end_at, note, amount_cents, created_at) VALUES (?, ?, ?, ?, ?, ?) RETURNING id",
  ).bind(houseId, start, start, str(b, "note") ?? "", amount, nowIso(c)).first<{ id: number }>();
  return c.json(await getEntry(c.env.DB, row!.id), 201);
});

entries.patch("/entries/:id", async (c) => {
  const entryId = id(c.req.param("id"));
  const e = await getEntry(c.env.DB, entryId);
  const b = await body(c.req);
  const start = b.start_at !== undefined ? isoOrFail(b.start_at, "start_at") : e.start_at;
  const amount = cents(b, "amount_cents", 0, MAX_EXPENSE_CENTS, "invalid_amount") ?? e.amount_cents;
  await c.env.DB.prepare("UPDATE time_entries SET start_at = ?, end_at = ?, note = ?, amount_cents = ? WHERE id = ?")
    .bind(start, start, str(b, "note") ?? e.note, amount, entryId).run();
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
  await requireHouse(c.env.DB, houseId);
  const limit = Math.min(200, Math.max(1, Number(c.req.query("limit")) || 50));
  const before = c.req.query("before");
  const beforeIso = before ? isoOrFail(before, "before") : "9999";
  const db = c.env.DB;
  const [rows, payments, expenses] = await db.batch([
    db.prepare(`SELECT ${ENTRY_COLS} FROM time_entries WHERE house_id = ? AND start_at < ? ORDER BY start_at DESC, id DESC LIMIT ?`)
      .bind(houseId, beforeIso, limit),
    db.prepare("SELECT id, house_id, amount_cents, paid_at, note FROM payments WHERE house_id = ? ORDER BY paid_at DESC, id DESC").bind(houseId),
    db.prepare(`SELECT ${EXPENSE_COLS} FROM expenses WHERE house_id = ? ORDER BY spent_at DESC, id DESC`).bind(houseId),
  ]);
  return c.json({
    entries: await withPhotos(db, rows.results as EntryRow[]),
    payments: payments.results as Payment[],
    expenses: expenses.results as Expense[],
    totals: await houseTotals(db, houseId, await getTimezone(db), nowIso(c)),
  });
});

entries.post("/houses/:id/mark-paid", async (c) => {
  const houseId = id(c.req.param("id"));
  await requireHouse(c.env.DB, houseId);
  const now = nowIso(c);
  const { owed_cents } = await houseTotals(c.env.DB, houseId, await getTimezone(c.env.DB), now);
  if (owed_cents <= 0) fail(400, "nothing_owed");
  // Insert only if owed is still what we read, so a double-tap can't record two payments.
  const p = await c.env.DB.prepare(
    `INSERT INTO payments (house_id, amount_cents, paid_at, note)
     SELECT ?, ?, ?, '' WHERE (
       SELECT COALESCE(SUM(a), 0) FROM (
         SELECT amount_cents AS a FROM time_entries WHERE house_id = ?1
         UNION ALL SELECT amount_cents FROM expenses WHERE house_id = ?1
         UNION ALL SELECT -amount_cents FROM payments WHERE house_id = ?1)) = ?2
     RETURNING id, house_id, amount_cents, paid_at, note`,
  ).bind(houseId, owed_cents, now).first<Payment>();
  if (!p) fail(400, "nothing_owed");
  return c.json(p, 201);
});

entries.delete("/payments/:id", async (c) => {
  const r = await c.env.DB.prepare("DELETE FROM payments WHERE id = ?").bind(id(c.req.param("id"))).run();
  if (!r.meta.changes) fail(404, "not_found");
  return c.json({ ok: true });
});

function description(b: Record<string, unknown>, required: boolean): string | undefined {
  const d = str(b, "description", 200);
  if (d === undefined ? required : !d) fail(400, "description_required");
  return d;
}

entries.post("/houses/:id/expenses", async (c) => {
  const houseId = id(c.req.param("id"));
  await requireHouse(c.env.DB, houseId);
  const b = await body(c.req);
  const desc = description(b, true)!;
  const amount = cents(b, "amount_cents", 1, MAX_EXPENSE_CENTS, "invalid_amount");
  if (amount === undefined) fail(400, "invalid_amount");
  const now = nowIso(c);
  const spent = b.spent_at !== undefined ? isoOrFail(b.spent_at, "spent_at") : now;
  const row = await c.env.DB.prepare(
    `INSERT INTO expenses (house_id, description, amount_cents, spent_at, created_at) VALUES (?, ?, ?, ?, ?) RETURNING ${EXPENSE_COLS}`,
  ).bind(houseId, desc, amount, spent, now).first<Expense>();
  return c.json(row, 201);
});

entries.patch("/expenses/:id", async (c) => {
  const expenseId = id(c.req.param("id"));
  const x = await getExpense(c.env.DB, expenseId);
  const b = await body(c.req);
  const desc = description(b, false) ?? x.description;
  const amount = cents(b, "amount_cents", 1, MAX_EXPENSE_CENTS, "invalid_amount") ?? x.amount_cents;
  const spent = b.spent_at !== undefined ? isoOrFail(b.spent_at, "spent_at") : x.spent_at;
  await c.env.DB.prepare("UPDATE expenses SET description = ?, amount_cents = ?, spent_at = ? WHERE id = ?")
    .bind(desc, amount, spent, expenseId).run();
  return c.json(await getExpense(c.env.DB, expenseId));
});

entries.delete("/expenses/:id", async (c) => {
  const r = await c.env.DB.prepare("DELETE FROM expenses WHERE id = ?").bind(id(c.req.param("id"))).run();
  if (!r.meta.changes) fail(404, "not_found");
  return c.json({ ok: true });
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
