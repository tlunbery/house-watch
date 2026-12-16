import "./styles.css";
import { route, type Route } from "./router";
import { h, icon } from "./ui";
import login from "./screens/login";

export type Screen = (root: HTMLElement, params: Record<string, string>) => Promise<void> | void;

const screens: Record<string, Screen> = { login };

/** Later modules register their screens here. */
export function register(map: Record<string, Screen>) {
  Object.assign(screens, map);
}

const TABS: [string, string, Parameters<typeof icon>[0], string[]][] = [
  ["#/", "Today", "home", ["home"]],
  ["#/houses", "Houses", "houses", ["houses", "house", "house-new", "house-edit", "entry", "entry-new"]],
  ["#/calendar", "Calendar", "calendar", ["calendar", "task", "task-new"]],
  ["#/settings", "Settings", "settings", ["settings"]],
];

let renderSeq = 0;

async function render() {
  const seq = ++renderSeq;
  const r: Route = route(location.hash);
  const app = document.getElementById("app")!;
  const root = h("div");
  const screen = screens[r.name] ?? screens.home;
  try {
    await screen(root, r.params);
  } catch (err) {
    if ((err as { status?: number }).status === 401) return; // api() already sent us to #/login
    console.error(err);
    root.replaceChildren(h("main", null, h("div", { class: "empty" }, h("strong", null, "Couldn't load this page"), "Check your connection and try again."),
      h("button", { class: "btn block", onclick: render }, "Retry")));
  }
  if (seq !== renderSeq) return; // a newer navigation won
  app.replaceChildren(root);
  if (r.name !== "login") {
    app.appendChild(h("nav", { class: "tabbar" },
      TABS.map(([href, label, ic, names]) => h("a", { href, class: names.includes(r.name) ? "on" : "" }, icon(ic, 24), label))));
  }
  window.scrollTo(0, 0);
}

export function rerender() {
  return render();
}

window.addEventListener("hashchange", render);

async function boot() {
  const mods = await Promise.all([
    import("./screens/index").catch(() => null),
  ]);
  for (const m of mods) if (m?.default) register(m.default);
  render();
  if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(console.error);
  if (route(location.hash).name !== "login") import("./push-client").then((m) => m.syncSubscription()).catch(() => {});
}
boot();
