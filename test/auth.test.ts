import { SELF } from "cloudflare:test";
import { it, expect } from "vitest";
import { signSession, verifySession } from "../src/auth";
import { api, BASE } from "./helpers";

const post = (password: string) =>
  SELF.fetch(BASE + "/api/login", {
    method: "POST",
    body: JSON.stringify({ password }),
    headers: { "content-type": "application/json" },
  });

it("rejects api calls without a session", async () => {
  expect((await SELF.fetch(BASE + "/api/houses")).status).toBe(401);
});

it("rejects a wrong password", async () => {
  expect((await post("nope")).status).toBe(401);
});

it("logs in and sets a 1-year HttpOnly cookie", async () => {
  const r = await post("test-pass");
  expect(r.status).toBe(200);
  const c = r.headers.get("set-cookie")!;
  expect(c).toMatch(/hw_session=/);
  expect(c).toMatch(/HttpOnly/i);
  expect(c).toMatch(/Max-Age=31536000/);
});

it("accepts the session cookie", async () => {
  expect((await api("/api/me")).status).toBe(200);
});

it("rejects a tampered or expired token", async () => {
  const t = await signSession("s", Date.now() + 1000);
  expect(await verifySession("s", t, Date.now())).toBe(true);
  expect(await verifySession("s", t + "x", Date.now())).toBe(false);
  expect(await verifySession("other", t, Date.now())).toBe(false);
  expect(await verifySession("s", t, Date.now() + 2000)).toBe(false);
});

it("locks sign-in after 10 wrong passwords in 15 minutes", async () => {
  const at = (password: string, now: string) =>
    SELF.fetch(BASE + "/api/login", { method: "POST", body: JSON.stringify({ password }), headers: { "content-type": "application/json", "x-test-now": now } });
  for (let i = 0; i < 10; i++) expect((await at("bad", "2030-01-01T00:00:00Z")).status).toBe(401);
  expect((await at("test-pass", "2030-01-01T00:05:00Z")).status).toBe(429);
  expect((await at("test-pass", "2030-01-01T00:20:00Z")).status).toBe(200);
});
