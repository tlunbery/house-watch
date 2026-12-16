import { api } from "./api";

export type PushState = "granted" | "denied" | "unsupported" | "needs-install";

const isIos = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const standalone = () => (navigator as any).standalone === true || matchMedia("(display-mode: standalone)").matches;

function b64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
  const s = atob(b64.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((b64.length + 3) % 4));
  return Uint8Array.from(s, (c) => c.charCodeAt(0));
}

export function pushSupport(): PushState | "ready" {
  if (!("serviceWorker" in navigator)) return "unsupported";
  if (!("PushManager" in window)) return isIos() && !standalone() ? "needs-install" : "unsupported";
  if (Notification.permission === "denied") return "denied";
  return Notification.permission === "granted" ? "granted" : "ready";
}

export async function currentSubscription(): Promise<PushSubscription | null> {
  if (!("serviceWorker" in navigator) || !("PushManager" in window)) return null;
  const reg = await navigator.serviceWorker.ready;
  return reg.pushManager.getSubscription();
}

/** Ask permission (must run from a tap), subscribe, and register with the server. */
export async function enablePush(): Promise<PushState> {
  const support = pushSupport();
  if (support === "unsupported" || support === "needs-install" || support === "denied") return support;
  const perm = await Notification.requestPermission();
  if (perm !== "granted") return "denied";
  const reg = await navigator.serviceWorker.ready;
  const { publicKey } = await api<{ publicKey: string }>("/api/push/key");
  let sub = await reg.pushManager.getSubscription();
  if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(publicKey) });
  await api("/api/push/subscribe", { method: "POST", json: sub.toJSON() });
  return "granted";
}

export async function disablePush(): Promise<void> {
  const sub = await currentSubscription();
  if (!sub) return;
  await api("/api/push/unsubscribe", { method: "POST", json: { endpoint: sub.endpoint } }).catch(() => {});
  await sub.unsubscribe();
}

/**
 * On every launch, re-send this device's subscription to the server (an idempotent upsert),
 * so reminders keep arriving even if the server dropped it or iOS rotated the endpoint.
 */
export async function syncSubscription(): Promise<void> {
  if (!("Notification" in window) || Notification.permission !== "granted") return;
  const sub = await currentSubscription().catch(() => null);
  if (sub) await api("/api/push/subscribe", { method: "POST", json: sub.toJSON() }).catch(() => {});
}
