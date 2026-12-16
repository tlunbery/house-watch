import { Hono } from "hono";
import type { AppEnv } from "../env";
import { body, fail, id, str } from "../http";
import { nowIso } from "../clock";
import { getHouse, type House } from "./houses";
import { getTimezone } from "./settings";
import { houseTotals, owedByHouse } from "../money";
import {
  addDays, expandDates, firstDueDate, localToUtc, nextDueDate, remindAt, toDay, utcToLocalDate,
  type Remind, type RepeatKind, type Schedule,
} from "../time";

export type Task = Schedule & {
  id: number; house_id: number; title: string; notes: string; remind: Remind; active: 0 | 1; created_at: string;
};
export type Occ = {
  id: number | null; task_id: number; house_id: number; house_name: string; title: string;
  due_date: string; due_at: string; done_at: string | null; overdue: boolean; projected: boolean;
};

const REPEATS: RepeatKind[] = ["none", "days", "weekly", "monthly"];
const REMINDS: Remind[] = ["none", "at", "1h", "morning", "day_before"];
const SCHEDULE_FIELDS = ["start_date", "time_of_day", "repeat_kind", "repeat_every", "repeat_weekdays", "remind"] as const;
const MAX_RANGE_DAYS = 62;

const isDate = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && fromIsoOk(v);
const fromIsoOk = (v: string) => !Number.isNaN(Date.parse(v + "T00:00:00Z")) && new Date(v + "T00:00:00Z").toISOString().startsWith(v);
const isTime = (v: unknown): v is string => typeof v === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(v);

async function getTask(db: D1Database, taskId: number): Promise<Task> {
  const t = await db.prepare("SELECT * FROM tasks WHERE id = ?").bind(taskId).first<Task>();
  if (!t) fail(404, "not_found");
  return t;
}

/** Validate a create/patch body into column values. `base` supplies defaults (the existing task on PATCH). */
function readTask(b: Record<string, unknown>, base: Partial<Task>): Omit<Task, "id" | "created_at"> {
  const out = {
    house_id: b.house_id !== undefined ? Number(b.house_id) : base.house_id,
    title: str(b, "title", 200) ?? base.title ?? "",
    notes: str(b, "notes") ?? base.notes ?? "",
    start_date: b.start_date !== undefined ? b.start_date : base.start_date,
    time_of_day: b.time_of_day !== undefined ? b.time_of_day : base.time_of_day ?? "09:00",
    repeat_kind: b.repeat_kind !== undefined ? b.repeat_kind : base.repeat_kind ?? "none",
    repeat_every: b.repeat_every !== undefined ? Number(b.repeat_every) : base.repeat_every ?? 1,
    repeat_weekdays: b.repeat_weekdays !== undefined ? b.repeat_weekdays : base.repeat_weekdays ?? "",
    remind: b.remind !== undefined ? b.remind : base.remind ?? "morning",
    active: (b.active !== undefined ? (b.active ? 1 : 0) : base.active ?? 1) as 0 | 1,
  };
  if (!Number.isInteger(out.house_id) || (out.house_id as number) <= 0) fail(400, "invalid_field", { field: "house_id" });
  if (!out.title) fail(400, "title_required");
  if (!isDate(out.start_date)) fail(400, "invalid_field", { field: "start_date" });
  if (!isTime(out.time_of_day)) fail(400, "invalid_field", { field: "time_of_day" });
  if (!REPEATS.includes(out.repeat_kind as RepeatKind)) fail(400, "invalid_field", { field: "repeat_kind" });
  if (!Number.isInteger(out.repeat_every) || out.repeat_every < 1 || out.repeat_every > 365) fail(400, "invalid_field", { field: "repeat_every" });
  if (typeof out.repeat_weekdays !== "string" || !/^([0-6](,[0-6])*)?$/.test(out.repeat_weekdays)) fail(400, "invalid_field", { field: "repeat_weekdays" });
  if (!REMINDS.includes(out.remind as Remind)) fail(400, "invalid_field", { field: "remind" });
  return out as Omit<Task, "id" | "created_at">;
}

/**
 * Insert the task's open occurrence: the first scheduled date after `afterLocalDate`
 * (or, when null, on/after today; a one-off keeps its own date even if past).
 * Skips dates that already have a row (e.g. done earlier today).
 */
export async function openNextOccurrence(db: D1Database, task: Task, afterLocalDate: string | null, tz: string, today: string): Promise<void> {
  if (!task.active) return;
  let date: string | null =
    afterLocalDate !== null
      ? nextDueDate(task, afterLocalDate)
      : task.repeat_kind === "none" ? task.start_date : firstDueDate(task, today);
  for (let i = 0; date && i < 20; i++) {
    const taken = await db.prepare("SELECT 1 FROM occurrences WHERE task_id = ? AND due_date = ?").bind(task.id, date).first();
    if (!taken) break;
    date = task.repeat_kind === "none" ? null : nextDueDate(task, date);
  }
  if (!date) return;
  await db.prepare("INSERT OR IGNORE INTO occurrences (task_id, due_date, due_at, remind_at) VALUES (?, ?, ?, ?)")
    .bind(task.id, date, localToUtc(date, task.time_of_day, tz), remindAt(date, task.time_of_day, task.remind, tz))
    .run();
}

/**
 * Keep a repeating series moving even when items are missed: if the task has no open
 * occurrence dated today or later, open the next scheduled one (missed ones stay open as overdue).
 */
export async function ensureUpcoming(db: D1Database, task: Task, tz: string, today: string): Promise<void> {
  if (!task.active || task.repeat_kind === "none") return;
  const upcoming = await db.prepare("SELECT 1 FROM occurrences WHERE task_id = ? AND done_at IS NULL AND due_date >= ?").bind(task.id, today).first();
  if (upcoming) return;
  const last = await db.prepare("SELECT MAX(due_date) AS d FROM occurrences WHERE task_id = ?").bind(task.id).first<{ d: string | null }>();
  const yesterday = addDays(today, -1);
  await openNextOccurrence(db, task, last?.d ? (last.d > yesterday ? last.d : yesterday) : null, tz, today);
}

/** Run ensureUpcoming for every active repeating task that needs it. */
export async function rollAll(db: D1Database, tz: string, today: string): Promise<void> {
  const { results } = await db.prepare(
    `SELECT t.* FROM tasks t JOIN houses h ON h.id = t.house_id
     WHERE t.active = 1 AND t.repeat_kind != 'none' AND h.archived = 0
       AND NOT EXISTS (SELECT 1 FROM occurrences o WHERE o.task_id = t.id AND o.done_at IS NULL AND o.due_date >= ?)`,
  ).bind(today).all<Task>();
  for (const t of results) await ensureUpcoming(db, t, tz, today);
}

/** Recompute due/remind times of open occurrences (after a time zone change). */
export async function recomputeOpen(db: D1Database, tz: string, now: string): Promise<void> {
  const { results } = await db.prepare(
    `SELECT o.id, o.due_date, o.remind_at, o.reminded_at, t.time_of_day, t.remind
     FROM occurrences o JOIN tasks t ON t.id = o.task_id WHERE o.done_at IS NULL`,
  ).all<{ id: number; due_date: string; remind_at: string | null; reminded_at: string | null; time_of_day: string; remind: Remind }>();
  const stmts = results.map((r) => {
    const due = localToUtc(r.due_date, r.time_of_day, tz);
    const rem = remindAt(r.due_date, r.time_of_day, r.remind, tz);
    // A reminder that now lies in the future should fire again at its new time.
    const resetReminded = rem !== null && rem > now ? null : r.reminded_at;
    return db.prepare("UPDATE occurrences SET due_at = ?, remind_at = ?, reminded_at = ? WHERE id = ?").bind(due, rem, resetReminded, r.id);
  });
  if (stmts.length) await db.batch(stmts);
}

type OccRow = { id: number; task_id: number; house_id: number; house_name: string; title: string; due_date: string; due_at: string; done_at: string | null };

const OCC_SELECT = `SELECT o.id, o.task_id, t.house_id, h.name AS house_name, t.title, o.due_date, o.due_at, o.done_at
  FROM occurrences o JOIN tasks t ON t.id = o.task_id JOIN houses h ON h.id = t.house_id`;

const toOcc = (r: OccRow, now: string): Occ => ({ ...r, overdue: !r.done_at && r.due_at < now, projected: false });

async function getOcc(db: D1Database, occId: number, now: string): Promise<Occ> {
  const r = await db.prepare(`${OCC_SELECT} WHERE o.id = ?`).bind(occId).first<OccRow>();
  if (!r) fail(404, "not_found");
  return toOcc(r, now);
}

async function context(c: { env: AppEnv["Bindings"] } & Parameters<typeof nowIso>[0]) {
  const tz = await getTimezone(c.env.DB);
  const now = nowIso(c);
  return { tz, now, today: utcToLocalDate(now, tz) };
}

const tasks = new Hono<AppEnv>();

tasks.get("/tasks", async (c) => {
  const houseId = c.req.query("house_id");
  if (houseId !== undefined && !/^\d+$/.test(houseId)) fail(400, "invalid_field", { field: "house_id" });
  const stmt = houseId
    ? c.env.DB.prepare("SELECT * FROM tasks WHERE house_id = ? ORDER BY title COLLATE NOCASE").bind(Number(houseId))
    : c.env.DB.prepare("SELECT * FROM tasks ORDER BY title COLLATE NOCASE");
  return c.json((await stmt.all<Task>()).results);
});

tasks.get("/tasks/:id", async (c) => c.json(await getTask(c.env.DB, id(c.req.param("id")))));

tasks.post("/tasks", async (c) => {
  const v = readTask(await body(c.req), {});
  if (!(await getHouse(c.env.DB, v.house_id))) fail(404, "not_found");
  const { tz, now, today } = await context(c);
  const t = await c.env.DB.prepare(
    `INSERT INTO tasks (house_id, title, notes, start_date, time_of_day, repeat_kind, repeat_every, repeat_weekdays, remind, active, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING *`,
  ).bind(v.house_id, v.title, v.notes, v.start_date, v.time_of_day, v.repeat_kind, v.repeat_every, v.repeat_weekdays, v.remind, v.active, now).first<Task>();
  await openNextOccurrence(c.env.DB, t!, null, tz, today);
  return c.json(t, 201);
});

tasks.patch("/tasks/:id", async (c) => {
  const old = await getTask(c.env.DB, id(c.req.param("id")));
  const b = await body(c.req);
  const v = readTask(b, old);
  if (v.house_id !== old.house_id && !(await getHouse(c.env.DB, v.house_id))) fail(404, "not_found");
  await c.env.DB.prepare(
    `UPDATE tasks SET house_id = ?, title = ?, notes = ?, start_date = ?, time_of_day = ?, repeat_kind = ?, repeat_every = ?,
     repeat_weekdays = ?, remind = ?, active = ? WHERE id = ?`,
  ).bind(v.house_id, v.title, v.notes, v.start_date, v.time_of_day, v.repeat_kind, v.repeat_every, v.repeat_weekdays, v.remind, v.active, old.id).run();

  const scheduleChanged = SCHEDULE_FIELDS.some((f) => String(v[f]) !== String(old[f])) || v.active !== old.active;
  if (scheduleChanged) {
    const { tz, today } = await context(c);
    await c.env.DB.prepare("DELETE FROM occurrences WHERE task_id = ? AND done_at IS NULL").bind(old.id).run();
    await openNextOccurrence(c.env.DB, await getTask(c.env.DB, old.id), null, tz, today);
  }
  return c.json(await getTask(c.env.DB, old.id));
});

tasks.delete("/tasks/:id", async (c) => {
  const t = await getTask(c.env.DB, id(c.req.param("id")));
  await c.env.DB.batch([
    c.env.DB.prepare("DELETE FROM occurrences WHERE task_id = ?").bind(t.id),
    c.env.DB.prepare("DELETE FROM tasks WHERE id = ?").bind(t.id),
  ]);
  return c.json({ ok: true });
});

tasks.post("/occurrences/:id/done", async (c) => {
  const { tz, now, today } = await context(c);
  const occId = id(c.req.param("id"));
  const occ = await getOcc(c.env.DB, occId, now);
  const res = await c.env.DB.prepare("UPDATE occurrences SET done_at = ? WHERE id = ? AND done_at IS NULL").bind(now, occId).run();
  if (!res.meta.changes) fail(409, "already_done");
  const task = await getTask(c.env.DB, occ.task_id);
  let next: Occ | null = null;
  if (task.repeat_kind !== "none") {
    await ensureUpcoming(c.env.DB, task, tz, today);
    const r = await c.env.DB.prepare(`${OCC_SELECT} WHERE o.task_id = ? AND o.done_at IS NULL AND o.due_date >= ? ORDER BY o.due_date LIMIT 1`)
      .bind(task.id, occ.due_date < today ? today : occ.due_date).first<OccRow>();
    next = r ? toOcc(r, now) : null;
  }
  return c.json({ done: await getOcc(c.env.DB, occId, now), next });
});

tasks.post("/occurrences/:id/undo", async (c) => {
  const { now, today } = await context(c);
  const occ = await getOcc(c.env.DB, id(c.req.param("id")), now);
  const occId = occ.id!;
  if (!occ.done_at) return c.json(occ);
  const keepFrom = occ.due_date > today ? occ.due_date : today;
  await c.env.DB.batch([
    c.env.DB.prepare("DELETE FROM occurrences WHERE task_id = ? AND done_at IS NULL AND reminded_at IS NULL AND id != ? AND due_date > ?")
      .bind(occ.task_id, occId, keepFrom),
    c.env.DB.prepare("UPDATE occurrences SET done_at = NULL WHERE id = ?").bind(occId),
  ]);
  return c.json(await getOcc(c.env.DB, occId, now));
});

tasks.get("/calendar", async (c) => {
  const from = c.req.query("from");
  const to = c.req.query("to");
  if (!isDate(from) || !isDate(to) || to < from) fail(400, "invalid_range");
  if (toDay(to) - toDay(from) + 1 > MAX_RANGE_DAYS) fail(400, "range_too_long");
  const { tz, now, today } = await context(c);
  await rollAll(c.env.DB, tz, today);

  const stored = await c.env.DB.prepare(
    `${OCC_SELECT} WHERE o.due_date BETWEEN ? AND ? AND h.archived = 0 AND (t.active = 1 OR o.done_at IS NOT NULL)`,
  ).bind(from, to).all<OccRow>();
  const out: Occ[] = stored.results.map((r) => toOcc(r, now));

  // Project future dates after each active task's open occurrence.
  // Project after each active series' latest stored row (open or done).
  const open = await c.env.DB.prepare(
    `SELECT t.*, h.name AS house_name, (SELECT MAX(o.due_date) FROM occurrences o WHERE o.task_id = t.id) AS open_date
     FROM tasks t JOIN houses h ON h.id = t.house_id
     WHERE t.active = 1 AND h.archived = 0 AND t.repeat_kind != 'none'
       AND EXISTS (SELECT 1 FROM occurrences o WHERE o.task_id = t.id AND o.done_at IS NULL)
       AND (SELECT MAX(o.due_date) FROM occurrences o WHERE o.task_id = t.id) <= ?`,
  ).bind(to).all<Task & { house_name: string; open_date: string }>();
  for (const t of open.results) {
    const start = addDays(t.open_date, 1) > from ? addDays(t.open_date, 1) : from;
    for (const d of expandDates(t, start, to)) {
      out.push({
        id: null, task_id: t.id, house_id: t.house_id, house_name: t.house_name, title: t.title,
        due_date: d, due_at: localToUtc(d, t.time_of_day, tz), done_at: null, overdue: false, projected: true,
      });
    }
  }
  out.sort((a, b) => (a.due_at < b.due_at ? -1 : a.due_at > b.due_at ? 1 : a.task_id - b.task_id));
  return c.json(out);
});

tasks.get("/today", async (c) => {
  const { tz, now, today } = await context(c);
  await rollAll(c.env.DB, tz, today);
  const { results } = await c.env.DB.prepare(
    `${OCC_SELECT} WHERE o.done_at IS NULL AND t.active = 1 AND h.archived = 0 AND o.due_date <= ? ORDER BY o.due_at`,
  ).bind(today).all<OccRow>();
  const occs = results.map((r) => toOcc(r, now));

  const houses = (await c.env.DB.prepare("SELECT * FROM houses WHERE archived = 0 ORDER BY name COLLATE NOCASE").all<House>()).results;
  const nexts = (await c.env.DB.prepare(
    `${OCC_SELECT} WHERE o.done_at IS NULL AND t.active = 1 AND h.archived = 0 ORDER BY o.due_at`,
  ).all<OccRow>()).results;
  const owed = await owedByHouse(c.env.DB);
  const rows = houses.map((house) => {
    const n = nexts.find((o) => o.house_id === house.id);
    return { house, next: n ? toOcc(n, now) : null, owed_cents: owed.get(house.id) ?? 0 };
  });
  rows.sort((a, b) => {
    if (a.next && b.next) return a.next.due_at < b.next.due_at ? -1 : a.next.due_at > b.next.due_at ? 1 : 0;
    return a.next ? -1 : b.next ? 1 : 0;
  });

  return c.json({
    totals: await houseTotals(c.env.DB, null, tz, now),
    overdue: occs.filter((o) => o.due_date < today),
    today: occs.filter((o) => o.due_date === today),
    houses: rows,
  });
});

export default tasks;
