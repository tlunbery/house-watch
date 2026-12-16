import { api, timezone, type Today } from "../api";
import { occRow } from "../components";
import { rerender } from "../main";
import { fmtDate, fmtMoney, h, icon } from "../ui";
import { stat } from "./house";

export default async function home(root: HTMLElement) {
  const [data, tz] = await Promise.all([api<Today>("/api/today"), timezone()]);
  const refresh = () => rerender();
  const main = h("main");

  main.append(
    h("h1", { class: "page-title" }, "Today"),
    h("p", { class: "page-sub" }, fmtDate(new Date().toISOString(), tz, { weekday: "long", month: "long", day: "numeric" })),
  );

  if (data.houses.length || data.totals.all_time_cents) {
    main.append(h("h2", { class: "section-title" }, "All houses"),
      h("div", { class: "totals", style: "margin-top:0" }, stat("Owed", data.totals.owed_cents), stat("This month", data.totals.month_cents)));
  }

  if (data.overdue.length) {
    main.append(h("h2", { class: "section-title danger" }, `Overdue (${data.overdue.length})`),
      h("div", { class: "card list" }, data.overdue.map((o) => occRow(o, tz, { onChange: refresh }))));
  }

  main.append(h("h2", { class: "section-title" }, "Due today"));
  main.append(data.today.length
    ? h("div", { class: "card list" }, data.today.map((o) => occRow(o, tz, { onChange: refresh })))
    : h("div", { class: "card" }, h("div", { class: "empty" }, data.houses.length ? "Nothing due today." : "")));

  main.append(h("h2", { class: "section-title" }, "Houses"));
  if (!data.houses.length) {
    main.append(h("div", { class: "card" }, h("div", { class: "empty" },
      h("strong", null, "Add your first house"),
      "Keep the address, owner's number and access notes in one place.",
      h("div", { class: "spacer" }),
      h("a", { class: "btn primary", href: "#/house/new" }, icon("plus", 20), "Add a house"))));
  } else {
    main.append(h("div", { class: "card list" }, data.houses.map(({ house, next, owed_cents }) =>
      h("a", { class: "row" + (next?.overdue ? " overdue" : ""), href: `#/house/${house.id}` },
        h("div", { class: "row-main" },
          h("div", { class: "row-title" }, house.name),
          h("div", { class: "row-sub" }, next ? `${next.overdue ? "Overdue: " : "Next: "}${next.title} · ${fmtDate(next.due_date, tz)}` : "Nothing scheduled")),
        owed_cents > 0 && h("span", { class: "owed-tag" }, `Owed ${fmtMoney(owed_cents)}`),
        h("span", { class: "row-chev" }, icon("chevron", 18))))));
  }

  root.append(main);
}
