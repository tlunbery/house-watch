import { SELF } from "cloudflare:test";

export const BASE = "https://hw.test";
let cookie: string | null = null;

export async function login(): Promise<string> {
  if (cookie) return cookie;
  const r = await SELF.fetch(BASE + "/api/login", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ password: "test-pass" }),
  });
  if (r.status !== 200) throw new Error("login failed " + r.status);
  cookie = r.headers.get("set-cookie")!.split(";")[0];
  return cookie;
}

type Init = RequestInit & { json?: unknown; now?: string };

/** Authenticated request. `json` sends a JSON body; `now` sets the test clock. */
export async function api(path: string, init: Init = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  headers.set("cookie", await login());
  if (init.now) headers.set("x-test-now", init.now);
  let body = init.body;
  if (init.json !== undefined) {
    headers.set("content-type", "application/json");
    body = JSON.stringify(init.json);
  }
  return SELF.fetch(BASE + path, { ...init, headers, body });
}

export async function apiJson<T = any>(path: string, init: Init = {}): Promise<T> {
  const r = await api(path, init);
  if (!r.ok) throw new Error(`${init.method ?? "GET"} ${path} → ${r.status}: ${await r.text()}`);
  return r.json() as Promise<T>;
}
