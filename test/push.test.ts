import { env, SELF } from "cloudflare:test";
import { it, expect, beforeEach, afterEach, vi } from "vitest";
import { sendReminders } from "../src/push";
import { api, apiJson, BASE } from "./helpers";

const NOW = "2026-12-16T15:00:00.000Z"; // 10:00 New York

async function fakeSubscription(endpoint: string) {
  const k = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
  const raw = new Uint8Array((await crypto.subtle.exportKey("raw", (k as CryptoKeyPair).publicKey)) as ArrayBuffer);
  const b64 = (u: Uint8Array) => btoa(String.fromCharCode(...u)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  return { endpoint, keys: { p256dh: b64(raw), auth: b64(crypto.getRandomValues(new Uint8Array(16))) } };
}

let calls: { url: string; body: Uint8Array; headers: Headers }[] = [];
let statusFor: (url: string) => number = () => 201;
const realFetch = globalThis.fetch;

beforeEach(async () => {
  calls = [];
  statusFor = () => 201;
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input: any, init: any) => {
    const url = typeof input === "string" ? input : input.url;
    if (!url.startsWith("https://web.push.apple.com/")) return realFetch(input, init);
    calls.push({ url, body: init.body, headers: new Headers(init.headers) });
    return new Response(null, { status: statusFor(url) });
  });
  await env.DB.prepare("DELETE FROM push_subscriptions").run();
  await env.DB.prepare("DELETE FROM occurrences").run();
  await env.DB.prepare("DELETE FROM tasks").run();
});
afterEach(() => vi.restoreAllMocks());

async function dueReminder(title = "Water plants") {
  const h = await apiJson("/api/houses", { method: "POST", json: { name: "Pine House" } });
  // due today 10:30, reminder "1h" → 09:30, already passed at NOW
  return apiJson("/api/tasks", { method: "POST", now: NOW, json: { house_id: h.id, title, start_date: "2026-12-16", time_of_day: "10:30", remind: "1h" } });
}
const subscribe = async (endpoint: string) =>
  expect((await api("/api/push/subscribe", { method: "POST", json: await fakeSubscription(endpoint) })).status).toBe(201);

it("serves the public key without login", async () => {
  const r = await SELF.fetch(BASE + "/api/push/key");
  expect(r.status).toBe(200);
  expect((await r.json<any>()).publicKey).toBe(env.VAPID_PUBLIC_KEY);
});

it("sends a due reminder once, encrypted, with VAPID auth", async () => {
  await subscribe("https://web.push.apple.com/a");
  await dueReminder();
  expect(await sendReminders(env, NOW)).toEqual({ sent: 1, removed: 0 });
  expect(calls).toHaveLength(1);
  expect(calls[0].headers.get("content-encoding")).toBe("aes128gcm");
  expect(calls[0].headers.get("authorization")).toMatch(/^vapid t=/);
  expect(await sendReminders(env, NOW)).toEqual({ sent: 0, removed: 0 });
});

it("does not double-send when runs overlap", async () => {
  await subscribe("https://web.push.apple.com/a");
  await dueReminder();
  await Promise.all([sendReminders(env, NOW), sendReminders(env, NOW)]);
  expect(calls).toHaveLength(1);
});

it("skips reminders that are not due yet or already done", async () => {
  await subscribe("https://web.push.apple.com/a");
  const t = await dueReminder();
  expect(await sendReminders(env, "2026-12-16T14:00:00.000Z")).toEqual({ sent: 0, removed: 0 }); // 09:00, before 09:30
  const occ = await env.DB.prepare("SELECT id FROM occurrences WHERE task_id = ?").bind(t.id).first<any>();
  await apiJson(`/api/occurrences/${occ.id}/done`, { method: "POST", now: NOW });
  expect(await sendReminders(env, NOW)).toEqual({ sent: 0, removed: 0 });
});

it("removes expired subscriptions and still delivers to the rest", async () => {
  await subscribe("https://web.push.apple.com/gone");
  await subscribe("https://web.push.apple.com/ok");
  statusFor = (u) => (u.endsWith("/gone") ? 410 : 201);
  await dueReminder();
  expect(await sendReminders(env, NOW)).toEqual({ sent: 1, removed: 1 });
  const left = await env.DB.prepare("SELECT endpoint FROM push_subscriptions").all<any>();
  expect(left.results.map((r: any) => r.endpoint)).toEqual(["https://web.push.apple.com/ok"]);
});

it("holds reminders until a device subscribes", async () => {
  await dueReminder();
  expect(await sendReminders(env, NOW)).toEqual({ sent: 0, removed: 0 });
  await subscribe("https://web.push.apple.com/late");
  expect(await sendReminders(env, "2026-12-16T18:00:00.000Z")).toEqual({ sent: 1, removed: 0 });
});

it("unsubscribes and sends a test push", async () => {
  await subscribe("https://web.push.apple.com/t");
  expect(await apiJson("/api/push/test", { method: "POST" })).toEqual({ sent: 1 });
  await apiJson("/api/push/unsubscribe", { method: "POST", json: { endpoint: "https://web.push.apple.com/t" } });
  expect(await apiJson("/api/push/test", { method: "POST" })).toEqual({ sent: 0 });
});

it("rejects malformed subscriptions", async () => {
  expect((await api("/api/push/subscribe", { method: "POST", json: { endpoint: "http://x", keys: {} } })).status).toBe(400);
});

it("rolls a missed repeating series forward and reminds about today's job", async () => {
  await subscribe("https://web.push.apple.com/a");
  const h = await apiJson("/api/houses", { method: "POST", json: { name: "Roll House" } });
  await apiJson("/api/tasks", { method: "POST", now: "2026-12-14T12:00:00.000Z", json: { house_id: h.id, title: "Daily", start_date: "2026-12-14", time_of_day: "09:00", repeat_kind: "days", remind: "at" } });
  await sendReminders(env, "2026-12-14T15:00:00.000Z"); // Monday's reminder
  calls = [];
  // Never ticked. Wednesday 09:00 local passes:
  expect(await sendReminders(env, "2026-12-16T14:30:00.000Z")).toEqual({ sent: 1, removed: 0 });
  const open = await env.DB.prepare("SELECT due_date FROM occurrences o JOIN tasks t ON t.id = o.task_id WHERE t.title = 'Daily' AND o.done_at IS NULL ORDER BY due_date").all<any>();
  expect(open.results.map((r: any) => r.due_date)).toEqual(["2026-12-14", "2026-12-16"]);
});

it("retries a reminder when delivery fails for a temporary reason", async () => {
  await subscribe("https://web.push.apple.com/a");
  await dueReminder();
  statusFor = () => 503;
  expect(await sendReminders(env, NOW)).toEqual({ sent: 0, removed: 0 });
  statusFor = () => 201;
  expect(await sendReminders(env, "2026-12-16T15:01:00.000Z")).toEqual({ sent: 1, removed: 0 });
});

it("gives each reminder its own notification tag", async () => {
  const { buildNotice } = await import("../src/push");
  const a = buildNotice({ id: 1, due_at: NOW, due_date: "2026-12-16", title: "A", house_id: 5, house_name: "H" }, NOW, "America/New_York");
  const b = buildNotice({ id: 2, due_at: NOW, due_date: "2026-12-16", title: "B", house_id: 5, house_name: "H" }, NOW, "America/New_York");
  expect(a.tag).not.toBe(b.tag);
  expect(a.url).toBe("/#/house/5");
});
