import type { Context } from "hono";
import type { AppEnv } from "./env";

/** Current time as a UTC ISO string. Tests may override it with the x-test-now header. */
export function nowIso(c: Context<AppEnv>): string {
  if (c.env.TEST_MODE === "1") {
    const h = c.req.header("x-test-now");
    if (h && !Number.isNaN(Date.parse(h))) return new Date(h).toISOString();
  }
  return new Date().toISOString();
}
