import { api, timezone, type Occ } from "../api";
import { monthGrid } from "../calendar-grid";
import { occRow } from "../components";
import { go } from "../router";
import { fmtDate, h, header, icon, localToday } from "../ui";

const DOW = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const addDays = (d: string, n: number) => new Date(Date.parse(d + "T00:00:00Z") + n * 864e5).toISOString().slice(0, 10);

export default async function calendar(root: HTMLElement, params: Record<string, string>) {
  const tz = await timezone();
  const today = localToday(tz);
  const view = params.view === "agenda" ? "agenda" : "month";
  const [ty, tm] = today.split("-").map(Number);
  const year = Number(params.y) || ty;
  const month = Number(params.m) || tm;
  let selected = params.d || (year === ty && month === tm ? today : `${year}-${String(month).padStart(2, "0")}-01`);
  const link = (p: Record<string, string | number>) => "#/calendar?" + new URLSearchParams(Object.entries(p).map(([k, v]) => [k, String(v)])).toString();

  const main = h("main");
  main.append(h("div", { class: "seg" },
    h("button", { class: view === "month" ? "on" : "", onclick: () => go(link({ y: year, m: month })) }, "Month"),
    h("button", { class: view === "agenda" ? "on" : "", onclick: () => go(link({ view: "agenda" })) }, "Next 14 days")));

  const refresh = () => go(location.hash);

  if (view === "agenda") {
    const items = await api<Occ[]>(`/api/calendar?from=${today}&to=${addDays(today, 13)}`);
    const overdue = (await api<{ overdue: Occ[] }>("/api/today")).overdue;
    if (overdue.length) {
      main.append(h("h2", { class: "section-title danger" }, "Overdue"), h("div", { class: "card list" }, overdue.map((o) => occRow(o, tz, { onChange: refresh, showDate: true }))));
    }
    const byDay = new Map<string, Occ[]>();
    for (const o of items) byDay.set(o.due_date, [...(byDay.get(o.due_date) ?? []), o]);
    if (!items.length) main.append(h("div", { class: "card" }, h("div", { class: "empty" }, "Nothing scheduled in the next two weeks.")));
    for (const [d, list] of byDay) {
      main.append(h("h2", { class: "section-title" }, d === today ? "Today" : d === addDays(today, 1) ? "Tomorrow" : fmtDate(d, tz, { weekday: "long", month: "short", day: "numeric" })),
        h("div", { class: "card list" }, list.map((o) => occRow(o, tz, { onChange: refresh }))));
    }
  } else {
    const grid = monthGrid(year, month);
    const from = grid[0][0];
    const to = grid[5][6];
    const items = await api<Occ[]>(`/api/calendar?from=${from}&to=${to}`);
    const overdueDates = new Set(items.filter((o) => o.overdue && !o.done_at).map((o) => o.due_date));
    const countByDay = new Map<string, number>();
    for (const o of items) if (!o.done_at) countByDay.set(o.due_date, (countByDay.get(o.due_date) ?? 0) + 1);

    const prev = month === 1 ? { y: year - 1, m: 12 } : { y: year, m: month - 1 };
    const next = month === 12 ? { y: year + 1, m: 1 } : { y: year, m: month + 1 };
    main.append(h("div", { class: "cal-head" },
      h("a", { class: "icon-btn", href: link(prev), "aria-label": "Previous month" }, icon("back")),
      h("h2", null, new Date(Date.UTC(year, month - 1, 15)).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" })),
      h("a", { class: "icon-btn", href: link(next), "aria-label": "Next month", style: "transform:scaleX(-1)" }, icon("back"))));

    const dayList = h("div");
    const showDay = () => {
      const list = items.filter((o) => o.due_date === selected);
      dayList.replaceChildren(
        h("h2", { class: "section-title" }, selected === today ? "Today" : fmtDate(selected, tz, { weekday: "long", month: "long", day: "numeric" })),
        list.length ? h("div", { class: "card list" }, list.map((o) => occRow(o, tz, { onChange: refresh })))
          : h("div", { class: "card" }, h("div", { class: "empty" }, "Nothing scheduled.")));
    };
    const cells: HTMLButtonElement[] = [];
    const gridEl = h("div", { class: "cal-grid" }, DOW.map((d) => h("div", { class: "cal-dow" }, d)),
      grid.flat().map((d) => {
        const n = countByDay.get(d) ?? 0;
        const btn = h("button", {
          class: ["cal-day", d.slice(5, 7) !== String(month).padStart(2, "0") ? "other" : "", d === today ? "today" : "", d === selected ? "sel" : ""].join(" "),
          "aria-label": `${fmtDate(d, tz, { weekday: "long", month: "long", day: "numeric" })}${n ? `, ${n} item${n > 1 ? "s" : ""}` : ""}`,
          onclick: () => {
            selected = d;
            cells.forEach((c) => c.classList.toggle("sel", c.dataset.d === d));
            showDay();
          },
        }, h("span", null, Number(d.slice(8))), h("span", { class: "dots" }, n ? h("span", { class: "dot" + (overdueDates.has(d) ? " red" : "") }) : null));
        btn.dataset.d = d;
        cells.push(btn);
        return btn;
      }));
    main.append(gridEl, dayList);
    showDay();
  }

  root.append(header("Calendar", { action: h("button", { class: "icon-btn", "aria-label": "Add reminder", onclick: () => go("#/task/new") }, icon("plus", 26)) }), main);
}
