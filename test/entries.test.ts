import { env } from "cloudflare:test";
import { it, expect, beforeEach } from "vitest";
import { api, apiJson } from "./helpers";

const newHouse = (name = "House " + Math.random().toString(36).slice(2, 7)) =>
  apiJson("/api/houses", { method: "POST", json: { name } });

beforeEach(async () => {
  const open = await apiJson("/api/entries/open");
  if (open) await apiJson(`/api/entries/${open.id}/clock-out`, { method: "POST", json: {} });
});

const PNG = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="), (ch) => ch.charCodeAt(0));

it("clocks in and out with a note", async () => {
  const h = await newHouse();
  const r = await api(`/api/houses/${h.id}/clock-in`, { method: "POST", now: "2026-12-16T14:00:00Z" });
  expect(r.status).toBe(201);
  const e = await r.json<any>();
  expect(e).toMatchObject({ house_id: h.id, end_at: null, minutes: null });
  expect((await apiJson("/api/entries/open")).house_name).toBe(h.name);
  const out = await apiJson(`/api/entries/${e.id}/clock-out`, { method: "POST", json: { note: "Watered plants" }, now: "2026-12-16T15:25:00Z" });
  expect(out).toMatchObject({ note: "Watered plants", minutes: 85, end_at: "2026-12-16T15:25:00.000Z" });
  expect(await apiJson("/api/entries/open")).toBeNull();
});

it("refuses a second clock-in, naming the open house", async () => {
  const a = await newHouse("First place");
  const b = await newHouse();
  await apiJson(`/api/houses/${a.id}/clock-in`, { method: "POST" });
  const r = await api(`/api/houses/${b.id}/clock-in`, { method: "POST" });
  expect(r.status).toBe(409);
  expect(await r.json()).toMatchObject({ error: "already_clocked_in", house_id: a.id, house_name: "First place" });
});

it("refuses clocking out twice", async () => {
  const h = await newHouse();
  const e = await apiJson(`/api/houses/${h.id}/clock-in`, { method: "POST" });
  await apiJson(`/api/entries/${e.id}/clock-out`, { method: "POST", json: {} });
  expect((await api(`/api/entries/${e.id}/clock-out`, { method: "POST", json: {} })).status).toBe(409);
});

it("refuses clock-in at an archived house", async () => {
  const h = await newHouse();
  await apiJson(`/api/houses/${h.id}`, { method: "PATCH", json: { archived: 1 } });
  expect((await api(`/api/houses/${h.id}/clock-in`, { method: "POST" })).status).toBe(400);
});

it("rejects end before start on manual entries and edits", async () => {
  const h = await newHouse();
  const bad = await api(`/api/houses/${h.id}/entries`, { method: "POST", json: { start_at: "2026-12-16T15:00:00Z", end_at: "2026-12-16T14:00:00Z" } });
  expect(bad.status).toBe(400);
  expect(await bad.json()).toMatchObject({ error: "end_before_start" });
  const e = await apiJson(`/api/houses/${h.id}/entries`, { method: "POST", json: { start_at: "2026-12-16T14:00:00Z", end_at: "2026-12-16T15:00:00Z", note: "x" } });
  expect(e.minutes).toBe(60);
  expect((await api(`/api/entries/${e.id}`, { method: "PATCH", json: { end_at: "2026-12-16T13:00:00Z" } })).status).toBe(400);
  const ok = await apiJson(`/api/entries/${e.id}`, { method: "PATCH", json: { note: "fixed" } });
  expect(ok.note).toBe("fixed");
});

it("lists entries newest first with week and month totals in local time", async () => {
  const h = await newHouse();
  const add = (s: string, e: string) => apiJson(`/api/houses/${h.id}/entries`, { method: "POST", json: { start_at: s, end_at: e } });
  await add("2026-12-14T14:00:00Z", "2026-12-14T15:00:00Z"); // Mon this week, 60
  await add("2026-12-16T14:00:00Z", "2026-12-16T14:30:00Z"); // Wed this week, 30
  await add("2026-12-02T14:00:00Z", "2026-12-02T14:20:00Z"); // this month, last week, 20
  await add("2026-11-20T14:00:00Z", "2026-11-20T14:45:00Z"); // last month, 45
  const r = await apiJson(`/api/houses/${h.id}/entries`, { now: "2026-12-17T03:00:00Z" }); // = Dec 16 22:00 NY
  expect(r.totals).toEqual({ week_minutes: 90, month_minutes: 110 });
  expect(r.entries.map((e: any) => e.minutes)).toEqual([30, 60, 20, 45]);
  const page = await apiJson(`/api/houses/${h.id}/entries?limit=2&before=2026-12-14T14:00:00.000Z`);
  expect(page.entries.map((e: any) => e.minutes)).toEqual([20, 45]);
});

it("stores, serves, and deletes photos", async () => {
  const h = await newHouse();
  const e = await apiJson(`/api/houses/${h.id}/entries`, { method: "POST", json: { start_at: "2026-12-16T14:00:00Z", end_at: "2026-12-16T15:00:00Z" } });
  const fd = new FormData();
  fd.append("file", new File([PNG], "a.png", { type: "image/png" }));
  const up = await api(`/api/entries/${e.id}/photos`, { method: "POST", body: fd });
  expect(up.status).toBe(201);
  const p = await up.json<any>();
  expect(p.url).toBe(`/api/photos/${p.id}`);
  const got = await api(p.url);
  expect(got.headers.get("content-type")).toBe("image/png");
  expect(new Uint8Array(await got.arrayBuffer())).toEqual(PNG);
  const listed = await apiJson(`/api/houses/${h.id}/entries`);
  expect(listed.entries[0].photos).toEqual([{ id: p.id, url: p.url }]);

  const key = (await env.DB.prepare("SELECT r2_key FROM photos WHERE id = ?").bind(p.id).first<any>()).r2_key;
  expect(await env.PHOTOS.get(key)).not.toBeNull();
  expect((await api(`/api/entries/${e.id}`, { method: "DELETE" })).status).toBe(200);
  expect(await env.PHOTOS.get(key)).toBeNull();
  expect((await api(p.url)).status).toBe(404);
});

it("rejects non-image uploads", async () => {
  const h = await newHouse();
  const e = await apiJson(`/api/houses/${h.id}/entries`, { method: "POST", json: { start_at: "2026-12-16T14:00:00Z", end_at: "2026-12-16T15:00:00Z" } });
  const fd = new FormData();
  fd.append("file", new File(["hi"], "a.txt", { type: "text/plain" }));
  expect((await api(`/api/entries/${e.id}/photos`, { method: "POST", body: fd })).status).toBe(400);
});

it("gets a single entry", async () => {
  const h = await newHouse();
  const e = await apiJson(`/api/houses/${h.id}/entries`, { method: "POST", json: { start_at: "2026-12-16T14:00:00Z", end_at: "2026-12-16T15:00:00Z", note: "one" } });
  expect(await apiJson(`/api/entries/${e.id}`)).toMatchObject({ id: e.id, note: "one", minutes: 60, photos: [] });
  expect((await api("/api/entries/999999")).status).toBe(404);
});

it("never reuses a deleted photo's id (phones cache photos by URL)", async () => {
  const h = await newHouse();
  const e = await apiJson(`/api/houses/${h.id}/entries`, { method: "POST", json: { start_at: "2026-12-16T14:00:00Z", end_at: "2026-12-16T15:00:00Z" } });
  const up = async () => {
    const fd = new FormData();
    fd.append("file", new File([PNG], "a.png", { type: "image/png" }));
    return (await api(`/api/entries/${e.id}/photos`, { method: "POST", body: fd })).json<any>();
  };
  const p1 = await up();
  await api(p1.url, { method: "DELETE" });
  const p2 = await up();
  expect(p2.id).not.toBe(p1.id);
});
