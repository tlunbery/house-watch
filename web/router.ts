export type Route = { name: string; params: Record<string, string> };

const PATTERNS: [RegExp, string, string[]][] = [
  [/^\/?$/, "home", []],
  [/^\/login$/, "login", []],
  [/^\/houses$/, "houses", []],
  [/^\/house\/new$/, "house-new", []],
  [/^\/house\/(\d+)$/, "house", ["id"]],
  [/^\/house\/(\d+)\/edit$/, "house-edit", ["id"]],
  [/^\/house\/(\d+)\/entry\/new$/, "entry-new", ["house"]],
  [/^\/entry\/(\d+)$/, "entry", ["id"]],
  [/^\/calendar$/, "calendar", []],
  [/^\/task\/new$/, "task-new", []],
  [/^\/task\/(\d+)$/, "task", ["id"]],
  [/^\/settings$/, "settings", []],
];

export function route(hash: string): Route {
  const raw = hash.replace(/^#/, "") || "/";
  const [path, query = ""] = raw.split("?");
  for (const [re, name, keys] of PATTERNS) {
    const m = re.exec(path);
    if (!m) continue;
    const params: Record<string, string> = {};
    for (const [k, v] of new URLSearchParams(query)) params[k] = v;
    keys.forEach((k, i) => (params[k] = m[i + 1]));
    return { name, params };
  }
  return { name: "home", params: {} };
}

export function go(hash: string) {
  if (location.hash === hash) window.dispatchEvent(new HashChangeEvent("hashchange"));
  else location.hash = hash;
}
