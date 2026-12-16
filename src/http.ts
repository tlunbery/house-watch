import { HTTPException } from "hono/http-exception";

export const MAX_TEXT = 2000;

/** Throw a JSON error response. */
export function fail(status: 400 | 404 | 409 | 413, error: string, extra: Record<string, unknown> = {}): never {
  throw new HTTPException(status, {
    res: new Response(JSON.stringify({ error, ...extra }), { status, headers: { "content-type": "application/json" } }),
  });
}

/** Parse a JSON object body, or fail with 400. */
export async function body(req: { json<T>(): Promise<T> }): Promise<Record<string, unknown>> {
  const b = await req.json<unknown>().catch(() => null);
  if (!b || typeof b !== "object" || Array.isArray(b)) fail(400, "invalid_json");
  return b as Record<string, unknown>;
}

/** Optional string field: undefined if absent, trimmed string otherwise. */
export function str(b: Record<string, unknown>, key: string, max = MAX_TEXT): string | undefined {
  const v = b[key];
  if (v === undefined) return undefined;
  if (v === null) return "";
  if (typeof v !== "string") fail(400, "invalid_field", { field: key });
  if (v.length > max) fail(400, "too_long", { field: key });
  return v.trim();
}

export function id(v: string | undefined): number {
  const n = Number(v);
  if (!Number.isInteger(n) || n <= 0) fail(404, "not_found");
  return n;
}

export function isoOrFail(v: unknown, field: string): string {
  if (typeof v !== "string" || Number.isNaN(Date.parse(v))) fail(400, "invalid_time", { field });
  return new Date(v).toISOString();
}
