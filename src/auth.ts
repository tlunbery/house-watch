import { Hono, type MiddlewareHandler } from "hono";
import { getCookie, setCookie, deleteCookie } from "hono/cookie";
import type { AppEnv } from "./env";
import { nowIso } from "./clock";

const COOKIE = "hw_session";
const MAX_FAILURES = 10;
const LOCK_WINDOW_MS = 15 * 60 * 1000;
const YEAR_S = 365 * 24 * 60 * 60;
const enc = new TextEncoder();

function b64url(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function hmac(secret: string, data: string): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(data)));
}

function safeEqual(a: string, b: string): boolean {
  const x = enc.encode(a);
  const y = enc.encode(b);
  let diff = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}

export async function signSession(secret: string, expMs: number): Promise<string> {
  const exp = String(expMs);
  return `${b64url(enc.encode(exp))}.${b64url(await hmac(secret, exp))}`;
}

export async function verifySession(secret: string, token: string, nowMs: number): Promise<boolean> {
  const [p, sig] = token.split(".");
  if (!p || !sig) return false;
  let exp: string;
  try {
    exp = atob(p.replace(/-/g, "+").replace(/_/g, "/"));
  } catch {
    return false;
  }
  if (!/^\d+$/.test(exp)) return false;
  if (!safeEqual(sig, b64url(await hmac(secret, exp)))) return false;
  return Number(exp) > nowMs;
}

const OPEN_PATHS = new Set(["/api/login", "/api/push/key"]);

export const requireSession: MiddlewareHandler<AppEnv> = async (c, next) => {
  if (OPEN_PATHS.has(c.req.path)) return next();
  const token = getCookie(c, COOKIE);
  if (!token || !(await verifySession(c.env.SESSION_SECRET, token, Date.now()))) {
    return c.json({ error: "unauthorized" }, 401);
  }
  return next();
};

const auth = new Hono<AppEnv>();

auth.post("/login", async (c) => {
  const now = nowIso(c);
  const since = new Date(Date.parse(now) - LOCK_WINDOW_MS).toISOString();
  const recent = await c.env.DB.prepare("SELECT COUNT(*) AS n FROM login_failures WHERE at > ? AND at <= ?").bind(since, now).first<{ n: number }>();
  if ((recent?.n ?? 0) >= MAX_FAILURES) return c.json({ error: "too_many_attempts" }, 429);

  const body = await c.req.json<{ password?: unknown }>().catch(() => ({}) as { password?: unknown });
  const pw = typeof body.password === "string" ? body.password : "";
  if (!c.env.APP_PASSWORD || !safeEqual(pw, c.env.APP_PASSWORD)) {
    await c.env.DB.batch([
      c.env.DB.prepare("INSERT INTO login_failures (at) VALUES (?)").bind(now),
      c.env.DB.prepare("DELETE FROM login_failures WHERE at < ?").bind(new Date(Date.parse(now) - 864e5).toISOString()),
    ]);
    return c.json({ error: "wrong_password" }, 401);
  }
  await c.env.DB.prepare("DELETE FROM login_failures").run();
  const token = await signSession(c.env.SESSION_SECRET, Date.now() + YEAR_S * 1000);
  setCookie(c, COOKIE, token, { httpOnly: true, secure: true, sameSite: "Lax", path: "/", maxAge: YEAR_S });
  return c.json({ ok: true });
});

auth.post("/logout", (c) => {
  deleteCookie(c, COOKIE, { path: "/", secure: true });
  return c.json({ ok: true });
});

auth.get("/me", (c) => c.json({ ok: true }));

export default auth;
