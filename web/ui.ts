type Child = Node | string | number | null | undefined | false | Child[];
type Attrs = Record<string, any> | null;

/** Tiny DOM builder: h("button", { class: "btn", onclick }, "Save") */
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Attrs = null, ...children: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs ?? {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2), v);
    else if (k === "class") el.className = v;
    else if (k === "html") el.innerHTML = v;
    else if (k in el && typeof v !== "string") (el as any)[k] = v;
    else el.setAttribute(k, v === true ? "" : String(v));
  }
  append(el, children);
  return el;
}

function append(el: Node, children: Child[]) {
  for (const c of children) {
    if (c === null || c === undefined || c === false) continue;
    if (Array.isArray(c)) append(el, c);
    else el.appendChild(typeof c === "object" ? c : document.createTextNode(String(c)));
  }
}

export function icon(name: keyof typeof ICONS, size = 22): HTMLElement {
  const span = document.createElement("span");
  span.className = "icon";
  span.innerHTML = `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name]}</svg>`;
  return span;
}

const ICONS = {
  home: '<path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.5V21h14V9.5"/><path d="M10 21v-6h4v6"/>',
  houses: '<path d="M2 11 8 6l6 5"/><path d="M4 10v10h8V10"/><path d="M14 9l4-3 4 3"/><path d="M16 8v12h6V8"/>',
  calendar: '<rect x="3" y="4.5" width="18" height="17" rx="2"/><path d="M3 9.5h18M8 2.5v4M16 2.5v4"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  back: '<path d="M15 18l-6-6 6-6"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  phone: '<path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1.9.4 1.8.7 2.7a2 2 0 0 1-.5 2.1L8 9.8a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.5c.9.3 1.8.6 2.7.7a2 2 0 0 1 1.7 2z"/>',
  pin: '<path d="M12 22s7-6.2 7-12a7 7 0 1 0-14 0c0 5.8 7 12 7 12z"/><circle cx="12" cy="10" r="2.5"/>',
  key: '<circle cx="7.5" cy="15.5" r="4.5"/><path d="M10.7 12.3 21 2M16 7l3 3M18 5l2 2"/>',
  camera: '<path d="M4 7h3l2-3h6l2 3h3a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V8a1 1 0 0 1 1-1z"/><circle cx="12" cy="13" r="4"/>',
  bell: '<path d="M18 8a6 6 0 1 0-12 0c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.7 21a2 2 0 0 1-3.4 0"/>',
  chevron: '<path d="M9 18l6-6-6-6"/>',
  repeat: '<path d="M17 2l4 4-4 4"/><path d="M3 11V9a3 3 0 0 1 3-3h15"/><path d="M7 22l-4-4 4-4"/><path d="M21 13v2a3 3 0 0 1-3 3H3"/>',
} as const;

let toastTimer: number | undefined;
export function toast(msg: string, action?: { label: string; run: () => void }) {
  document.querySelector(".toast")?.remove();
  const el = h("div", { class: "toast", role: "status" }, h("span", null, msg),
    action && h("button", { class: "toast-action", onclick: () => { el.remove(); action.run(); } }, action.label));
  document.body.appendChild(el);
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => el.remove(), action ? 5000 : 3000);
}

export function errorMessage(err: unknown): string {
  const e = err as { body?: { error?: string }; status?: number; message?: string };
  const code = e?.body?.error;
  const known: Record<string, string> = {
    end_before_start: "End time must be after start time",
    name_required: "Please enter a name",
    title_required: "Please enter what needs doing",
    not_an_image: "That file isn't a photo",
    too_large: "That photo is too big (10 MB max)",
    invalid_timezone: "Unknown time zone",
  };
  if (code && known[code]) return known[code];
  if (!navigator.onLine) return "You're offline. Try again when you have signal.";
  return "Something went wrong. Please try again.";
}

export function fmtMinutes(n: number | null | undefined): string {
  if (n === null || n === undefined) return "";
  if (n < 1) return "under 1 m";
  const hrs = Math.floor(n / 60);
  const m = n % 60;
  if (!hrs) return `${m} m`;
  return m ? `${hrs} h ${m} m` : `${hrs} h`;
}

export function fmtTime(iso: string, tz: string): string {
  return new Date(iso).toLocaleTimeString("en-US", { timeZone: tz, hour: "numeric", minute: "2-digit" });
}

/** Accepts a UTC ISO instant or a local YYYY-MM-DD date. */
export function fmtDate(v: string, tz: string, opts: Intl.DateTimeFormatOptions = { weekday: "short", month: "short", day: "numeric" }): string {
  if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return new Date(v + "T12:00:00Z").toLocaleDateString("en-US", { ...opts, timeZone: "UTC" });
  return new Date(v).toLocaleDateString("en-US", { ...opts, timeZone: tz });
}

/** Today's local date (YYYY-MM-DD) in tz. */
export function localToday(tz: string, at: Date = new Date()): string {
  return at.toLocaleDateString("en-CA", { timeZone: tz });
}

/** Local date + HH:MM in tz → ISO (inverse of the display helpers). */
export function localInputToIso(date: string, time: string, tz: string): string {
  const guess = Date.parse(`${date}T${time}:00Z`);
  const offset = (t: number) => {
    const s = new Date(t).toLocaleString("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
    const [md, hm] = s.split(", ");
    const [mo, d, y] = md.split("/");
    return Date.parse(`${y}-${mo}-${d}T${hm}:00Z`) - t;
  };
  const t1 = guess - offset(guess);
  return new Date(guess - offset(t1)).toISOString();
}

/** ISO → { date: YYYY-MM-DD, time: HH:MM } in tz, for <input> values. */
export function isoToLocalInput(iso: string, tz: string): { date: string; time: string } {
  const d = new Date(iso);
  return {
    date: d.toLocaleDateString("en-CA", { timeZone: tz }),
    time: d.toLocaleTimeString("en-GB", { timeZone: tz, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }),
  };
}

export function header(title: string, opts: { back?: string; action?: HTMLElement } = {}): HTMLElement {
  return h("header", { class: "topbar" },
    opts.back ? h("a", { class: "back", href: opts.back, "aria-label": "Back" }, icon("back")) : h("span", { class: "back-spacer" }),
    h("h1", null, title),
    opts.action ?? h("span", { class: "back-spacer" }));
}

export function field(label: string, input: HTMLElement, hint?: string): HTMLElement {
  // Only wrap single form controls in <label>; a group of buttons inside a label would
  // all be named after the label (the first button "steals" it).
  const isControl = input instanceof HTMLInputElement || input instanceof HTMLTextAreaElement || input instanceof HTMLSelectElement;
  if (isControl) return h("label", { class: "field" }, h("span", { class: "field-label" }, label), input, hint && h("span", { class: "field-hint" }, hint));
  const labelId = "f" + Math.random().toString(36).slice(2, 9);
  if (!input.getAttribute("aria-label")) input.setAttribute("aria-labelledby", labelId);
  return h("div", { class: "field", role: "group", "aria-labelledby": labelId },
    h("span", { class: "field-label", id: labelId }, label), input, hint && h("span", { class: "field-hint" }, hint));
}

export function sheet(content: HTMLElement): { el: HTMLElement; close: () => void } {
  const backdrop = h("div", { class: "sheet-backdrop" });
  const panel = h("div", { class: "sheet", role: "dialog", "aria-modal": "true" }, h("div", { class: "sheet-grip" }), content);
  const close = () => backdrop.remove();
  backdrop.addEventListener("click", (e) => { if (e.target === backdrop) close(); });
  backdrop.appendChild(panel);
  document.body.appendChild(backdrop);
  return { el: panel, close };
}
