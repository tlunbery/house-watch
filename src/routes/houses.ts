import { Hono } from "hono";
import type { AppEnv } from "../env";
import { body, fail, id, str } from "../http";
import { nowIso } from "../clock";

export type House = {
  id: number; name: string; address: string; owner_name: string; owner_phone: string;
  access_notes: string; notes: string; archived: 0 | 1; created_at: string;
};

const FIELDS = ["name", "address", "owner_name", "owner_phone", "access_notes", "notes"] as const;

export async function getHouse(db: D1Database, houseId: number): Promise<House | null> {
  return db.prepare("SELECT * FROM houses WHERE id = ?").bind(houseId).first<House>();
}

const houses = new Hono<AppEnv>();

houses.get("/", async (c) => {
  const archived = c.req.query("archived") === "1" ? 1 : 0;
  const { results } = await c.env.DB.prepare("SELECT * FROM houses WHERE archived = ? ORDER BY name COLLATE NOCASE")
    .bind(archived).all<House>();
  return c.json(results);
});

houses.post("/", async (c) => {
  const b = await body(c.req);
  const vals = FIELDS.map((f) => str(b, f) ?? "");
  if (!vals[0]) fail(400, "name_required");
  const row = await c.env.DB.prepare(
    `INSERT INTO houses (${FIELDS.join(", ")}, created_at) VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING *`,
  ).bind(...vals, nowIso(c)).first<House>();
  return c.json(row, 201);
});

houses.get("/:id", async (c) => {
  const h = await getHouse(c.env.DB, id(c.req.param("id")));
  if (!h) fail(404, "not_found");
  return c.json(h);
});

houses.patch("/:id", async (c) => {
  const houseId = id(c.req.param("id"));
  if (!(await getHouse(c.env.DB, houseId))) fail(404, "not_found");
  const b = await body(c.req);
  const sets: string[] = [];
  const vals: unknown[] = [];
  for (const f of FIELDS) {
    const v = str(b, f);
    if (v === undefined) continue;
    if (f === "name" && !v) fail(400, "name_required");
    sets.push(`${f} = ?`);
    vals.push(v);
  }
  if (b.archived !== undefined) {
    sets.push("archived = ?");
    vals.push(b.archived ? 1 : 0);
  }
  if (sets.length) {
    await c.env.DB.prepare(`UPDATE houses SET ${sets.join(", ")} WHERE id = ?`).bind(...vals, houseId).run();
  }
  return c.json(await getHouse(c.env.DB, houseId));
});

export default houses;
