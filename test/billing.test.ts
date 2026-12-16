import { it, expect } from "vitest";
import { api, apiJson } from "./helpers";

const NOW = "2026-12-16T15:00:00.000Z"; // 10 AM New York

const newHouse = (name = "House " + Math.random().toString(36).slice(2, 7)) =>
  apiJson("/api/houses", { method: "POST", json: { name } });
const checkIn = (houseId: number, now = NOW) => apiJson(`/api/houses/${houseId}/check-in`, { method: "POST", now });
const totals = async (houseId: number, now = NOW) => (await apiJson(`/api/houses/${houseId}/entries`, { now })).totals;
const markPaid = (houseId: number) => api(`/api/houses/${houseId}/mark-paid`, { method: "POST", now: NOW });

it("check-in charges the current price and adds to owed/month/all-time", async () => {
  const h = await newHouse();
  const r = await api(`/api/houses/${h.id}/check-in`, { method: "POST", now: NOW });
  expect(r.status).toBe(201);
  const e = await r.json<any>();
  expect(e).toMatchObject({ house_id: h.id, amount_cents: 3000, start_at: NOW, photos: [] });
  expect(e).not.toHaveProperty("end_at");
  expect(e).not.toHaveProperty("minutes");
  expect(await totals(h.id)).toEqual({ owed_cents: 3000, month_cents: 3000, all_time_cents: 3000 });
});

it("every check-in counts, even twice in a day", async () => {
  const h = await newHouse();
  await checkIn(h.id);
  await checkIn(h.id);
  expect((await totals(h.id)).owed_cents).toBe(6000);
});

it("price change does not rewrite history", async () => {
  const h = await newHouse();
  await checkIn(h.id);
  expect(await apiJson("/api/settings", { method: "PUT", json: { rate_cents: 4500 } })).toMatchObject({ rate_cents: 4500 });
  expect((await apiJson("/api/settings")).rate_cents).toBe(4500);
  const e = await checkIn(h.id);
  expect(e.amount_cents).toBe(4500);
  expect((await totals(h.id)).all_time_cents).toBe(7500);
  await apiJson("/api/settings", { method: "PUT", json: { rate_cents: 3000 } });
});

it("mark paid zeroes owed and keeps month/all-time", async () => {
  const h = await newHouse();
  await checkIn(h.id);
  await checkIn(h.id);
  const r = await markPaid(h.id);
  expect(r.status).toBe(201);
  expect(await r.json()).toMatchObject({ house_id: h.id, amount_cents: 6000, paid_at: NOW });
  expect(await totals(h.id)).toEqual({ owed_cents: 0, month_cents: 6000, all_time_cents: 6000 });
  const list = await apiJson(`/api/houses/${h.id}/entries`, { now: NOW });
  expect(list.payments.map((p: any) => p.amount_cents)).toEqual([6000]);
});

it("mark paid with nothing owed is refused", async () => {
  const h = await newHouse();
  const r = await markPaid(h.id);
  expect(r.status).toBe(400);
  expect(await r.json()).toMatchObject({ error: "nothing_owed" });
});

it("deleting a payment restores owed", async () => {
  const h = await newHouse();
  await checkIn(h.id);
  await checkIn(h.id);
  const p = await (await markPaid(h.id)).json<any>();
  expect((await api(`/api/payments/${p.id}`, { method: "DELETE" })).status).toBe(200);
  expect((await totals(h.id)).owed_cents).toBe(6000);
  expect((await api(`/api/payments/${p.id}`, { method: "DELETE" })).status).toBe(404);
});

it("owed can go negative after deleting a paid check-in", async () => {
  const h = await newHouse();
  const e = await checkIn(h.id);
  await markPaid(h.id);
  await apiJson(`/api/entries/${e.id}`, { method: "DELETE" });
  expect((await totals(h.id)).owed_cents).toBe(-3000);
  expect((await markPaid(h.id)).status).toBe(400);
});

it("this month uses local time", async () => {
  const h = await newHouse();
  // Nov 30, 11:30 PM in New York: November, not December.
  await apiJson(`/api/houses/${h.id}/entries`, { method: "POST", json: { start_at: "2026-12-01T04:30:00Z" } });
  // Dec 31, 11:30 PM in New York: December.
  await apiJson(`/api/houses/${h.id}/entries`, { method: "POST", json: { start_at: "2027-01-01T04:30:00Z" } });
  expect(await totals(h.id, "2027-01-01T04:45:00Z")).toEqual({ owed_cents: 6000, month_cents: 3000, all_time_cents: 6000 });
});

it("past check-ins default to the current price; amount can be edited", async () => {
  const h = await newHouse();
  const r = await api(`/api/houses/${h.id}/entries`, { method: "POST", json: { start_at: "2026-12-10T15:00:00Z", note: "Fed cat" } });
  expect(r.status).toBe(201);
  const e = await r.json<any>();
  expect(e).toMatchObject({ amount_cents: 3000, note: "Fed cat", start_at: "2026-12-10T15:00:00.000Z" });
  const custom = await apiJson(`/api/houses/${h.id}/entries`, { method: "POST", json: { start_at: "2026-12-11T15:00:00Z", amount_cents: 2500 } });
  expect(custom.amount_cents).toBe(2500);
  const edited = await apiJson(`/api/entries/${e.id}`, { method: "PATCH", json: { amount_cents: 4000, start_at: "2026-12-12T15:00:00Z" } });
  expect(edited).toMatchObject({ amount_cents: 4000, note: "Fed cat", start_at: "2026-12-12T15:00:00.000Z" });
  expect((await totals(h.id)).all_time_cents).toBe(6500);
  expect((await api(`/api/entries/${e.id}`, { method: "PATCH", json: { amount_cents: -1 } })).status).toBe(400);
  expect((await api(`/api/houses/${h.id}/entries`, { method: "POST", json: {} })).status).toBe(400);
});

it("today view has all-houses totals and per-house owed, archived houses included in totals", async () => {
  const before = (await apiJson("/api/today", { now: NOW })).totals;
  const a = await newHouse();
  const b = await newHouse();
  await checkIn(a.id);
  await checkIn(b.id);
  await checkIn(b.id);
  await apiJson(`/api/houses/${b.id}`, { method: "PATCH", json: { archived: 1 } });
  const t = await apiJson("/api/today", { now: NOW });
  expect(t).not.toHaveProperty("open_entry");
  expect(t.totals.owed_cents - before.owed_cents).toBe(9000);
  expect(t.totals.month_cents - before.month_cents).toBe(9000);
  expect(t.totals.all_time_cents - before.all_time_cents).toBe(9000);
  expect(t.houses.find((r: any) => r.house.id === a.id).owed_cents).toBe(3000);
  expect((await api(`/api/houses/${b.id}/check-in`, { method: "POST", now: NOW })).status).toBe(400);
});

it("rejects a bad price", async () => {
  for (const rate_cents of [-1, 1.5, "x", 100001]) {
    const r = await api("/api/settings", { method: "PUT", json: { rate_cents } });
    expect(r.status).toBe(400);
    expect(await r.json()).toMatchObject({ error: "invalid_rate" });
  }
  expect((await apiJson("/api/settings")).rate_cents).toBe(3000);
});

it("expenses add to owed, month and all-time, and are cleared by mark paid", async () => {
  const h = await newHouse();
  await checkIn(h.id);
  const r = await api(`/api/houses/${h.id}/expenses`, { method: "POST", json: { description: "Light bulbs", amount_cents: 1250 }, now: NOW });
  expect(r.status).toBe(201);
  expect(await r.json()).toMatchObject({ house_id: h.id, description: "Light bulbs", amount_cents: 1250, spent_at: NOW });
  expect(await totals(h.id)).toEqual({ owed_cents: 4250, month_cents: 4250, all_time_cents: 4250 });
  const p = await (await markPaid(h.id)).json<any>();
  expect(p.amount_cents).toBe(4250);
  expect(await totals(h.id)).toEqual({ owed_cents: 0, month_cents: 4250, all_time_cents: 4250 });
  const list = await apiJson(`/api/houses/${h.id}/entries`, { now: NOW });
  expect(list.expenses).toEqual([expect.objectContaining({ description: "Light bulbs", amount_cents: 1250 })]);
});

it("expenses can be edited and removed; bad expenses are refused", async () => {
  const h = await newHouse();
  const x = await apiJson(`/api/houses/${h.id}/expenses`, { method: "POST", json: { description: "Salt", amount_cents: 800, spent_at: "2026-11-20T15:00:00Z" }, now: NOW });
  expect(await totals(h.id)).toEqual({ owed_cents: 800, month_cents: 0, all_time_cents: 800 });
  const ed = await apiJson(`/api/expenses/${x.id}`, { method: "PATCH", json: { description: "Water softener salt", amount_cents: 900 } });
  expect(ed).toMatchObject({ description: "Water softener salt", amount_cents: 900, spent_at: "2026-11-20T15:00:00.000Z" });
  expect((await totals(h.id)).owed_cents).toBe(900);
  for (const json of [{ description: "", amount_cents: 100 }, { description: "x", amount_cents: 0 }, { description: "x", amount_cents: 1.5 }, { description: "x".repeat(201), amount_cents: 100 }]) {
    expect((await api(`/api/houses/${h.id}/expenses`, { method: "POST", json })).status).toBe(400);
  }
  const bad = await api(`/api/houses/${h.id}/expenses`, { method: "POST", json: { description: "x", amount_cents: 0 } });
  expect(await bad.json()).toMatchObject({ error: "invalid_amount" });
  expect((await api(`/api/expenses/${x.id}`, { method: "PATCH", json: { amount_cents: 0 } })).status).toBe(400);
  expect((await api(`/api/expenses/${x.id}`, { method: "DELETE" })).status).toBe(200);
  expect((await totals(h.id)).owed_cents).toBe(0);
  expect((await api(`/api/expenses/${x.id}`, { method: "DELETE" })).status).toBe(404);
});

it("a double-tap on mark paid records only one payment", async () => {
  const h = await newHouse();
  await checkIn(h.id);
  const rs = await Promise.all([markPaid(h.id), markPaid(h.id), markPaid(h.id)]);
  expect(rs.map((r) => r.status).sort()).toEqual([201, 400, 400]);
  const list = await apiJson(`/api/houses/${h.id}/entries`, { now: NOW });
  expect(list.payments).toHaveLength(1);
  expect(list.totals.owed_cents).toBe(0);
});

it("one house's credit doesn't hide what another house owes in the all-houses total", async () => {
  const before = (await apiJson("/api/today", { now: NOW })).totals.owed_cents;
  const a = await newHouse();
  const b = await newHouse();
  await checkIn(a.id);
  await checkIn(a.id);
  const e = await checkIn(b.id);
  await markPaid(b.id);
  await apiJson(`/api/entries/${e.id}`, { method: "DELETE" }); // b is now in credit by $30
  const t = await apiJson("/api/today", { now: NOW });
  expect(t.totals.owed_cents - before).toBe(6000);
  expect(t.houses.find((r: any) => r.house.id === b.id).owed_cents).toBe(-3000);
});
