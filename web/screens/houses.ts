import { api, type House } from "../api";
import { go } from "../router";
import { h, header, icon } from "../ui";

export default async function houses(root: HTMLElement, params: Record<string, string>) {
  const archived = params.archived === "1";
  const list = await api<House[]>(`/api/houses${archived ? "?archived=1" : ""}`);
  const main = h("main");
  main.append(h("div", { class: "seg" },
    h("button", { class: archived ? "" : "on", onclick: () => go("#/houses") }, "Active"),
    h("button", { class: archived ? "on" : "", onclick: () => go("#/houses?archived=1") }, "Archived")));
  main.append(list.length
    ? h("div", { class: "card list" }, list.map((x) =>
        h("a", { class: "row", href: `#/house/${x.id}` },
          h("div", { class: "row-main" }, h("div", { class: "row-title" }, x.name), x.address && h("div", { class: "row-sub" }, x.address)),
          h("span", { class: "row-chev" }, icon("chevron", 18)))))
    : h("div", { class: "card" }, h("div", { class: "empty" }, archived ? "No archived houses." : "No houses yet.")));
  root.append(header("Houses", { action: h("a", { class: "icon-btn", href: "#/house/new", "aria-label": "Add house" }, icon("plus", 26)) }), main);
}
