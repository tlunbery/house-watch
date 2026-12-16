import { it, expect } from "vitest";
import { api, apiJson } from "./helpers";

const NOW = "2026-12-16T15:00:00.000Z"; // 10:00 in New York, local date 2026-12-16
const at = (path: string, init: any = {}) => apiJson(path, { now: NOW, ...init });
const newHouse = (name = "H " + Math.random().toString(36).slice(2, 7)) => at("/api/houses", { method: "POST", json: { name } });
const newTask = (json: any) => at("/api/tasks", { method: "POST", json });
const openOcc = async (taskId: number, now = NOW) => {
  const cal = await apiJson("/api/calendar?from=2026-11-01&to=2026-12-31", { now });
  return cal.find((o: any) => o.task_id === taskId && !o.projected && !o.done_at);
};

it("validates input", async () => {
  const h = await newHouse();
  expect((await api("/api/tasks", { method: "POST", now: NOW, json: { house_id: h.id, title: "", start_date: "2026-12-16" } })).status).toBe(400);
  expect((await api("/api/tasks", { method: "POST", now: NOW, json: { house_id: h.id, title: "x", start_date: "12/16/2026" } })).status).toBe(400);
  expect((await api("/api/tasks", { method: "POST", now: NOW, json: { house_id: h.id, title: "x", start_date: "2026-12-16", remind: "sometimes" } })).status).toBe(400);
  expect((await api("/api/tasks", { method: "POST", now: NOW, json: { house_id: 999999, title: "x", start_date: "2026-12-16" } })).status).toBe(404);
});

it("creates an open occurrence and rolls forward when done", async () => {
  const h = await newHouse();
  const t = await newTask({ house_id: h.id, title: "Water plants", start_date: "2026-12-16", time_of_day: "09:00", repeat_kind: "days", repeat_every: 2, remind: "at" });
  const o = await openOcc(t.id);
  expect(o).toMatchObject({ due_date: "2026-12-16", due_at: "2026-12-16T14:00:00.000Z", title: "Water plants", house_name: h.name, overdue: true });

  const r1 = await at(`/api/occurrences/${o.id}/done`, { method: "POST" });
  expect(r1.done.done_at).toBe(NOW);
  expect(r1.next.due_date).toBe("2026-12-18");

  const late = "2026-12-23T15:00:00.000Z"; // 5 days after the Dec 18 due date
  const r2 = await apiJson(`/api/occurrences/${r1.next.id}/done`, { method: "POST", now: late });
  expect(r2.next.due_date).toBe("2026-12-24");
  expect((await api(`/api/occurrences/${r1.next.id}/done`, { method: "POST", now: late })).status).toBe(409);
});

it("undo restores the occurrence and removes the next one", async () => {
  const h = await newHouse();
  const t = await newTask({ house_id: h.id, title: "Mail", start_date: "2026-12-16", repeat_kind: "days", repeat_every: 1 });
  const o = await openOcc(t.id);
  const r = await at(`/api/occurrences/${o.id}/done`, { method: "POST" });
  await at(`/api/occurrences/${o.id}/undo`, { method: "POST" });
  const again = await openOcc(t.id);
  expect(again.id).toBe(o.id);
  const cal = await at("/api/calendar?from=2026-12-17&to=2026-12-17");
  expect(cal.filter((x: any) => x.task_id === t.id && x.id === r.next.id)).toEqual([]);
});

it("one-off tasks have no next occurrence", async () => {
  const h = await newHouse();
  const t = await newTask({ house_id: h.id, title: "Furnace filter", start_date: "2026-12-20", time_of_day: "10:00" });
  const o = await openOcc(t.id);
  expect(o.due_date).toBe("2026-12-20");
  expect(o.overdue).toBe(false);
  expect((await at(`/api/occurrences/${o.id}/done`, { method: "POST" })).next).toBeNull();
});

it("a one-off in the past is immediately overdue", async () => {
  const h = await newHouse();
  const t = await newTask({ house_id: h.id, title: "Past job", start_date: "2026-12-10" });
  expect((await openOcc(t.id)).due_date).toBe("2026-12-10");
});

it("calendar mixes stored and projected dates without duplicates", async () => {
  const h = await newHouse();
  const t = await newTask({ house_id: h.id, title: "Check", start_date: "2026-12-16", repeat_kind: "weekly", repeat_weekdays: "1,4" });
  const cal = (await at("/api/calendar?from=2026-12-14&to=2026-12-27")).filter((o: any) => o.task_id === t.id);
  expect(cal.map((o: any) => [o.due_date, o.projected])).toEqual([
    ["2026-12-17", false], ["2026-12-21", true], ["2026-12-24", true],
  ]);
  expect((await api("/api/calendar?from=2026-12-01&to=2027-02-28", { now: NOW })).status).toBe(400);
});

it("editing the time moves the open occurrence; pausing removes it", async () => {
  const h = await newHouse();
  const t = await newTask({ house_id: h.id, title: "Edit me", start_date: "2026-12-18", time_of_day: "09:00" });
  await at(`/api/tasks/${t.id}`, { method: "PATCH", json: { time_of_day: "13:30" } });
  expect((await openOcc(t.id)).due_at).toBe("2026-12-18T18:30:00.000Z");
  await at(`/api/tasks/${t.id}`, { method: "PATCH", json: { title: "Renamed" } });
  expect((await openOcc(t.id)).title).toBe("Renamed");
  await at(`/api/tasks/${t.id}`, { method: "PATCH", json: { active: 0 } });
  expect(await openOcc(t.id)).toBeUndefined();
  await at(`/api/tasks/${t.id}`, { method: "PATCH", json: { active: 1 } });
  expect((await openOcc(t.id)).due_date).toBe("2026-12-18");
});

it("today view shows overdue, today, and next per house", async () => {
  const h = await newHouse("Today House");
  const old = await newTask({ house_id: h.id, title: "Old", start_date: "2026-12-13" });
  const now1 = await newTask({ house_id: h.id, title: "Later today", start_date: "2026-12-16", time_of_day: "16:00" });
  const v = await at("/api/today");
  expect(v.overdue.find((o: any) => o.task_id === old.id)).toMatchObject({ overdue: true, due_date: "2026-12-13" });
  expect(v.today.find((o: any) => o.task_id === now1.id)).toMatchObject({ overdue: false });
  const row = v.houses.find((x: any) => x.house.id === h.id);
  expect(row.next.task_id).toBe(old.id);
  // stays overdue days later until done
  const later = await apiJson("/api/today", { now: "2026-12-19T15:00:00.000Z" });
  expect(later.overdue.some((o: any) => o.task_id === old.id)).toBe(true);
});

it("archived houses drop out of the today view", async () => {
  const h = await newHouse();
  const t = await newTask({ house_id: h.id, title: "Hidden", start_date: "2026-12-16" });
  await at(`/api/houses/${h.id}`, { method: "PATCH", json: { archived: 1 } });
  const v = await at("/api/today");
  expect(v.houses.some((x: any) => x.house.id === h.id)).toBe(false);
  expect([...v.today, ...v.overdue].some((o: any) => o.task_id === t.id)).toBe(false);
});

it("lists and deletes tasks", async () => {
  const h = await newHouse();
  const t = await newTask({ house_id: h.id, title: "Del", start_date: "2026-12-16" });
  expect((await at(`/api/tasks?house_id=${h.id}`)).map((x: any) => x.title)).toEqual(["Del"]);
  await at(`/api/tasks/${t.id}`, { method: "DELETE" });
  expect(await at(`/api/tasks?house_id=${h.id}`)).toEqual([]);
  expect(await openOcc(t.id)).toBeUndefined();
});

it("a missed repeating job keeps the series going (spec: next opens when the current one passes)", async () => {
  const h = await newHouse();
  const t = await at("/api/tasks", { method: "POST", now: "2026-12-14T12:00:00.000Z",
    json: { house_id: h.id, title: "Feed cat", start_date: "2026-12-14", time_of_day: "09:00", repeat_kind: "days", repeat_every: 1, remind: "at" } });
  // Created on Monday Dec 14 → open occurrence Dec 14; now it's Wednesday Dec 16, never ticked.
  const wed = await at("/api/today");
  expect(wed.overdue.filter((o: any) => o.task_id === t.id).map((o: any) => o.due_date)).toEqual(["2026-12-14"]);
  expect(wed.today.filter((o: any) => o.task_id === t.id).map((o: any) => o.due_date)).toEqual(["2026-12-16"]);
  // Ticking Monday's late must not skip today's job.
  const mon = wed.overdue.find((o: any) => o.task_id === t.id);
  const r = await at(`/api/occurrences/${mon.id}/done`, { method: "POST" });
  expect(r.next.due_date).toBe("2026-12-16");
  const after = await at("/api/today");
  expect(after.today.filter((o: any) => o.task_id === t.id).map((o: any) => o.due_date)).toEqual(["2026-12-16"]);
  // Calendar shows no duplicate dates for the task.
  const cal = (await at("/api/calendar?from=2026-12-14&to=2026-12-20")).filter((o: any) => o.task_id === t.id).map((o: any) => o.due_date);
  expect(cal).toEqual([...new Set(cal)]);
  expect(cal).toEqual(["2026-12-14", "2026-12-16", "2026-12-17", "2026-12-18", "2026-12-19", "2026-12-20"]);
});

it("changing the time zone moves already-scheduled items", async () => {
  const h = await newHouse();
  const t = await newTask({ house_id: h.id, title: "TZ move", start_date: "2026-12-20", time_of_day: "09:00", remind: "at" });
  expect((await openOcc(t.id)).due_at).toBe("2026-12-20T14:00:00.000Z");
  await at("/api/settings", { method: "PUT", json: { timezone: "America/Chicago" } });
  try {
    expect((await openOcc(t.id)).due_at).toBe("2026-12-20T15:00:00.000Z");
  } finally {
    await at("/api/settings", { method: "PUT", json: { timezone: "America/New_York" } });
  }
  expect((await openOcc(t.id)).due_at).toBe("2026-12-20T14:00:00.000Z");
});

it("rejects a non-numeric house filter with 400", async () => {
  expect((await api("/api/tasks?house_id=abc", { now: NOW })).status).toBe(400);
});
