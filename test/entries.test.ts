import { env } from "cloudflare:test";
import { it, expect } from "vitest";
import { api, apiJson } from "./helpers";

const newHouse = (name = "House " + Math.random().toString(36).slice(2, 7)) =>
  apiJson("/api/houses", { method: "POST", json: { name } });

const PNG = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="), (ch) => ch.charCodeAt(0));

it("removes the old clock routes", async () => {
  const h = await newHouse();
  expect((await api(`/api/houses/${h.id}/clock-in`, { method: "POST" })).status).toBe(404);
  expect((await api("/api/entries/open")).status).toBe(404);
});

it("rejects a missing or bad time on past check-ins and edits", async () => {
  const h = await newHouse();
  const bad = await api(`/api/houses/${h.id}/entries`, { method: "POST", json: { start_at: "nope" } });
  expect(bad.status).toBe(400);
  expect(await bad.json()).toMatchObject({ error: "invalid_time" });
  const e = await apiJson(`/api/houses/${h.id}/entries`, { method: "POST", json: { start_at: "2026-12-16T14:00:00Z", note: "x" } });
  expect((await api(`/api/entries/${e.id}`, { method: "PATCH", json: { start_at: "nope" } })).status).toBe(400);
  const ok = await apiJson(`/api/entries/${e.id}`, { method: "PATCH", json: { note: "fixed" } });
  expect(ok).toMatchObject({ note: "fixed", start_at: "2026-12-16T14:00:00.000Z" });
});

it("lists check-ins newest first and pages with before", async () => {
  const h = await newHouse();
  const add = (s: string, amount_cents: number) => apiJson(`/api/houses/${h.id}/entries`, { method: "POST", json: { start_at: s, amount_cents } });
  await add("2026-12-14T14:00:00Z", 1);
  await add("2026-12-16T14:00:00Z", 2);
  await add("2026-12-02T14:00:00Z", 3);
  await add("2026-11-20T14:00:00Z", 4);
  const r = await apiJson(`/api/houses/${h.id}/entries`);
  expect(r.entries.map((e: any) => e.amount_cents)).toEqual([2, 1, 3, 4]);
  const page = await apiJson(`/api/houses/${h.id}/entries?limit=2&before=2026-12-14T14:00:00.000Z`);
  expect(page.entries.map((e: any) => e.amount_cents)).toEqual([3, 4]);
});

it("stores, serves, and deletes photos", async () => {
  const h = await newHouse();
  const e = await apiJson(`/api/houses/${h.id}/entries`, { method: "POST", json: { start_at: "2026-12-16T14:00:00Z" } });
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
  const e = await apiJson(`/api/houses/${h.id}/entries`, { method: "POST", json: { start_at: "2026-12-16T14:00:00Z" } });
  const fd = new FormData();
  fd.append("file", new File(["hi"], "a.txt", { type: "text/plain" }));
  expect((await api(`/api/entries/${e.id}/photos`, { method: "POST", body: fd })).status).toBe(400);
});

it("gets a single entry", async () => {
  const h = await newHouse();
  const e = await apiJson(`/api/houses/${h.id}/entries`, { method: "POST", json: { start_at: "2026-12-16T14:00:00Z", note: "one" } });
  expect(await apiJson(`/api/entries/${e.id}`)).toMatchObject({ id: e.id, note: "one", amount_cents: 3000, photos: [] });
  expect((await api("/api/entries/999999")).status).toBe(404);
});

it("never reuses a deleted photo's id (phones cache photos by URL)", async () => {
  const h = await newHouse();
  const e = await apiJson(`/api/houses/${h.id}/entries`, { method: "POST", json: { start_at: "2026-12-16T14:00:00Z" } });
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
