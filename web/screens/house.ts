import { api, ApiError, timezone, type Entry, type House, type Occ } from "../api";
import { elapsed, occRow } from "../components";
import { rerender } from "../main";
import { uploadPhoto } from "../photo";
import { go } from "../router";
import { errorMessage, field, fmtDate, fmtMinutes, fmtTime, h, header, icon, sheet, toast } from "../ui";

type EntriesResp = { entries: Entry[]; totals: { week_minutes: number; month_minutes: number } };

/** Bottom sheet shown when clocking out: note + optional photos. */
export function clockOutSheet(entry: Entry & { house_name?: string }, done: () => void) {
  const note = h("textarea", { placeholder: "e.g. Watered plants, brought in mail, checked furnace", "aria-label": "What did you do?" });
  note.value = entry.note;
  const files = h("input", { type: "file", accept: "image/*", multiple: true, "aria-label": "Add photos" });
  const err = h("p", { class: "error" });
  const save = h("button", { class: "btn primary block", type: "submit" }, "Clock out");
  const s = sheet(h("form", { class: "form", onsubmit: async (e: Event) => {
    e.preventDefault();
    save.disabled = true;
    save.textContent = "Saving…";
    err.textContent = "";
    try {
      await api(`/api/entries/${entry.id}/clock-out`, { method: "POST", json: { note: note.value } });
      for (const f of Array.from(files.files ?? [])) await uploadPhoto(entry.id, f);
      s.close();
      toast(`Clocked out · ${fmtMinutes(Math.max(1, elapsed(entry.start_at)))}`);
      done();
    } catch (e2) {
      err.textContent = errorMessage(e2);
      save.disabled = false;
      save.textContent = "Clock out";
    }
  } },
    h("h2", null, entry.house_name ? `Clock out of ${entry.house_name}` : "Clock out"),
    field("What did you do?", note),
    field("Photos (optional)", files),
    err, save));
  setTimeout(() => note.focus(), 50);
}

export default async function house(root: HTMLElement, params: Record<string, string>) {
  const hid = Number(params.id);
  const [x, tz, log, cal, open] = await Promise.all([
    api<House>(`/api/houses/${hid}`),
    timezone(),
    api<EntriesResp>(`/api/houses/${hid}/entries?limit=20`),
    api<Occ[]>(`/api/calendar?from=${new Date(Date.now() - 31 * 864e5).toLocaleDateString("en-CA")}&to=${new Date(Date.now() + 30 * 864e5).toLocaleDateString("en-CA")}`),
    api<(Entry & { house_name: string }) | null>("/api/entries/open"),
  ]);
  const refresh = () => rerender();
  const main = h("main");

  // --- details ---
  const details = h("div", { class: "card list" });
  if (x.address) details.append(h("a", { class: "info-line", href: `https://maps.apple.com/?q=${encodeURIComponent(x.address)}`, target: "_blank", rel: "noopener" }, icon("pin", 20), h("div", null, x.address)));
  if (x.owner_name || x.owner_phone) {
    details.append(h(x.owner_phone ? "a" : "div", { class: "info-line", href: x.owner_phone ? `tel:${x.owner_phone.replace(/[^\d+]/g, "")}` : undefined },
      icon("phone", 20), h("div", null, x.owner_name || "Owner", x.owner_phone && h("div", { class: "row-sub" }, x.owner_phone))));
  }
  if (x.access_notes) details.append(h("div", { class: "info-line access" }, icon("key", 20), h("div", { class: "note", style: "margin:0" }, x.access_notes)));
  if (x.notes) details.append(h("div", { class: "info-line" }, h("div", { class: "note", style: "margin:0" }, x.notes)));
  if (details.childElementCount) main.append(details);

  if (x.archived) {
    main.append(h("p", { class: "muted" }, "This house is archived."),
      h("button", { class: "btn block", onclick: async () => { await api(`/api/houses/${hid}`, { method: "PATCH", json: { archived: 0 } }); refresh(); } }, "Restore house"));
  } else {
    // --- clock ---
    main.append(h("div", { class: "spacer" }));
    if (open && open.house_id === hid) {
      main.append(h("button", { class: "btn clock-btn out", onclick: () => clockOutSheet({ ...open, house_name: x.name }, refresh) },
        icon("clock", 24), `Clock out · ${fmtMinutes(elapsed(open.start_at)) || "just now"}`));
    } else {
      main.append(h("button", { class: "btn primary clock-btn", onclick: async (e: Event) => {
        (e.currentTarget as HTMLButtonElement).disabled = true;
        try {
          await api(`/api/houses/${hid}/clock-in`, { method: "POST" });
          toast(`Clocked in at ${x.name}`);
        } catch (err) {
          if (err instanceof ApiError && err.status === 409) {
            toast(`You're still clocked in at ${err.body.house_name}`, { label: "Go there", run: () => go(`#/house/${err.body.house_id}`) });
          } else toast(errorMessage(err));
        }
        refresh();
      } }, icon("clock", 24), "Clock in"));
    }
  }

  // --- totals ---
  main.append(h("div", { class: "totals" },
    h("div", { class: "stat" }, h("div", { class: "stat-label" }, "This week"), h("div", { class: "stat-value" }, log.totals.week_minutes ? fmtMinutes(log.totals.week_minutes) : "0 h")),
    h("div", { class: "stat" }, h("div", { class: "stat-label" }, "This month"), h("div", { class: "stat-value" }, log.totals.month_minutes ? fmtMinutes(log.totals.month_minutes) : "0 h"))));

  // --- upcoming ---
  const mine = cal.filter((o) => o.house_id === hid && !o.done_at).slice(0, 5);
  main.append(h("h2", { class: "section-title" }, "Coming up"));
  main.append(h("div", { class: "card list" },
    mine.map((o) => occRow(o, tz, { showHouse: false, showDate: true, onChange: refresh })),
    !x.archived && h("a", { class: "row", href: `#/task/new?house=${hid}` }, icon("plus", 20), h("div", { class: "row-main row-title", style: "color:var(--accent)" }, "Add a reminder or job"))));

  // --- work log ---
  main.append(h("h2", { class: "section-title" }, "Work log"));
  const logList = h("div", { class: "card list" });
  const renderEntries = (entries: Entry[]) => entries.map((e) =>
    h("a", { class: "row", href: `#/entry/${e.id}`, style: "align-items:flex-start" },
      h("div", { class: "row-main" },
        h("div", { class: "row-title" }, `${fmtDate(e.start_at, tz)} · ${fmtTime(e.start_at, tz)}${e.end_at ? "–" + fmtTime(e.end_at, tz) : " (in progress)"}`),
        e.minutes !== null && h("div", { class: "row-sub" }, fmtMinutes(e.minutes)),
        e.note && h("div", { class: "note" }, e.note),
        e.photos.length > 0 && h("div", { class: "thumbs" }, e.photos.map((p) => h("img", { src: p.url, alt: "Photo", loading: "lazy" })))),
      h("span", { class: "row-chev" }, icon("chevron", 18))));
  logList.append(...renderEntries(log.entries));
  if (!log.entries.length) logList.append(h("div", { class: "empty" }, "No visits logged yet."));
  main.append(logList);

  let oldest = log.entries.at(-1)?.start_at;
  if (log.entries.length === 20) {
    const more = h("button", { class: "btn block", style: "margin-top:10px", onclick: async () => {
      const next = await api<EntriesResp>(`/api/houses/${hid}/entries?limit=20&before=${encodeURIComponent(oldest!)}`);
      logList.append(...renderEntries(next.entries));
      oldest = next.entries.at(-1)?.start_at ?? oldest;
      if (next.entries.length < 20) more.remove();
    } }, "Load more");
    main.append(more);
  }

  main.append(h("div", { class: "btn-row" },
    h("a", { class: "btn", href: `#/house/${hid}/entry/new` }, "Add past visit"),
    h("a", { class: "btn", href: `#/house/${hid}/edit` }, "Edit house")));

  root.append(header(x.name, { back: "#/houses" }), main);
}
