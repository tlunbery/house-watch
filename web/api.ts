export class ApiError extends Error {
  constructor(public status: number, public body: any) {
    super(body?.error ?? `HTTP ${status}`);
  }
}

type Init = RequestInit & { json?: unknown };

export async function api<T = any>(path: string, init: Init = {}): Promise<T> {
  const headers = new Headers(init.headers);
  let body = init.body;
  if (init.json !== undefined) {
    headers.set("content-type", "application/json");
    body = JSON.stringify(init.json);
  }
  const res = await fetch(path, { ...init, headers, body, credentials: "same-origin" });
  const data = res.headers.get("content-type")?.includes("json") ? await res.json() : null;
  if (res.status === 401 && path !== "/api/login") {
    location.hash = "#/login";
    throw new ApiError(401, data);
  }
  if (!res.ok) throw new ApiError(res.status, data);
  return data as T;
}

// ---- shared API types (mirror the server) ----
export type House = {
  id: number; name: string; address: string; owner_name: string; owner_phone: string;
  access_notes: string; notes: string; archived: 0 | 1; created_at: string;
};
export type Entry = {
  id: number; house_id: number; start_at: string; end_at: string | null; note: string;
  minutes: number | null; photos: { id: number; url: string }[];
};
export type Occ = {
  id: number | null; task_id: number; house_id: number; house_name: string; title: string;
  due_date: string; due_at: string; done_at: string | null; overdue: boolean; projected: boolean;
};
export type Task = {
  id: number; house_id: number; title: string; notes: string; start_date: string; time_of_day: string;
  repeat_kind: "none" | "days" | "weekly" | "monthly"; repeat_every: number; repeat_weekdays: string;
  remind: "none" | "at" | "1h" | "morning" | "day_before"; active: 0 | 1;
};
export type Today = {
  open_entry: (Entry & { house_name: string }) | null;
  overdue: Occ[]; today: Occ[]; houses: { house: House; next: Occ | null }[];
};

let tzCache: string | null = null;
export async function timezone(): Promise<string> {
  if (!tzCache) tzCache = (await api<{ timezone: string }>("/api/settings")).timezone;
  return tzCache;
}
export function setTimezoneCache(tz: string) {
  tzCache = tz;
}
