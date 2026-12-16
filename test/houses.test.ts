import { it, expect, describe } from "vitest";
import { api, apiJson } from "./helpers";

const uid = () => Math.random().toString(36).slice(2, 8);

describe("houses", () => {
  it("creates a house with trimmed name", async () => {
    const r = await api("/api/houses", { method: "POST", json: { name: "  Oak House  ", address: "1 Oak St" } });
    expect(r.status).toBe(201);
    const h = await r.json<any>();
    expect(h).toMatchObject({ name: "Oak House", address: "1 Oak St", archived: 0, owner_phone: "" });
    expect(typeof h.id).toBe("number");
  });

  it("rejects an empty name", async () => {
    expect((await api("/api/houses", { method: "POST", json: { name: "   " } })).status).toBe(400);
  });

  it("rejects over-long text", async () => {
    expect((await api("/api/houses", { method: "POST", json: { name: "x", notes: "a".repeat(2001) } })).status).toBe(400);
  });

  it("lists houses sorted by name, case-insensitive", async () => {
    const t = uid();
    for (const n of [`zeta ${t}`, `Alpha ${t}`, `beta ${t}`]) await api("/api/houses", { method: "POST", json: { name: n } });
    const list = await apiJson<any[]>("/api/houses");
    const mine = list.map((h) => h.name).filter((n: string) => n.endsWith(t));
    expect(mine).toEqual([`Alpha ${t}`, `beta ${t}`, `zeta ${t}`]);
  });

  it("patches only given fields", async () => {
    const h = await apiJson("/api/houses", { method: "POST", json: { name: "P", address: "A", notes: "N" } });
    const u = await apiJson(`/api/houses/${h.id}`, { method: "PATCH", json: { notes: "New" } });
    expect(u).toMatchObject({ name: "P", address: "A", notes: "New" });
  });

  it("archives and filters", async () => {
    const h = await apiJson("/api/houses", { method: "POST", json: { name: `Arch ${uid()}` } });
    await apiJson(`/api/houses/${h.id}`, { method: "PATCH", json: { archived: 1 } });
    expect((await apiJson<any[]>("/api/houses")).some((x) => x.id === h.id)).toBe(false);
    expect((await apiJson<any[]>("/api/houses?archived=1")).some((x) => x.id === h.id)).toBe(true);
    expect((await api(`/api/houses/${h.id}`, { method: "DELETE" })).status).toBe(404);
  });

  it("returns 404 for unknown ids", async () => {
    expect((await api("/api/houses/999999")).status).toBe(404);
    expect((await api("/api/houses/999999", { method: "PATCH", json: { name: "x" } })).status).toBe(404);
  });
});

describe("settings", () => {
  it("defaults, saves, and validates the time zone", async () => {
    expect(await apiJson("/api/settings")).toEqual({ timezone: "America/New_York", rate_cents: 3000 });
    await apiJson("/api/settings", { method: "PUT", json: { timezone: "Europe/London" } });
    expect(await apiJson("/api/settings")).toEqual({ timezone: "Europe/London", rate_cents: 3000 });
    expect((await api("/api/settings", { method: "PUT", json: { timezone: "Mars/Base" } })).status).toBe(400);
    await apiJson("/api/settings", { method: "PUT", json: { timezone: "America/New_York" } });
  });
});
