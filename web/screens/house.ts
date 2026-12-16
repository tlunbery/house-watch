import { api, type Entry, type Expense, type House, type Occ, type Payment, type Settings, type Totals } from "../api";
import { occRow } from "../components";
import { rerender } from "../main";
import { centsToInput, parseDollars } from "../money";
import { errorMessage, field, fmtDate, fmtMoney, fmtTime, h, header, icon, localInputToIso, localToday, isoToLocalInput, sheet, toast } from "../ui";

type EntriesResp = { entries: Entry[]; payments: Payment[]; expenses: Expense[]; totals: Totals };
const PAGE = 20;

/** Bottom sheet to add or edit a miscellaneous expense billed to the homeowner. */
export function expenseSheet(houseId: number, tz: string, existing: Expense | null, done: () => void) {
  const what = h("input", { type: "text", maxlength: "200", placeholder: "e.g. Light bulbs, softener salt", required: true });
  what.value = existing?.description ?? "";
  const amount = h("input", { type: "text", inputmode: "decimal", placeholder: "0.00", required: true });
  amount.value = existing ? centsToInput(existing.amount_cents) : "";
  const startDate = existing ? isoToLocalInput(existing.spent_at, tz).date : localToday(tz);
  const date = h("input", { type: "date", value: startDate, required: true });
  const err = h("p", { class: "error", role: "alert" });
  const save = h("button", { class: "btn primary block", type: "submit" }, "Save expense");
  const s = sheet(h("form", { class: "form", onsubmit: async (e: Event) => {
    e.preventDefault();
    err.textContent = "";
    const cents = parseDollars(amount.value);
    if (!what.value.trim()) { err.textContent = "Please say what the expense was for"; return; }
    if (cents === null || cents < 1) { err.textContent = "Enter an amount in dollars, like 12.50"; return; }
    const json: Record<string, unknown> = { description: what.value.trim(), amount_cents: cents };
    // A new expense dated today keeps the current time; any other date is noon that day.
    if (date.value !== startDate || !existing && date.value !== localToday(tz)) json.spent_at = localInputToIso(date.value, "12:00", tz);
    save.disabled = true;
    try {
      if (existing) await api(`/api/expenses/${existing.id}`, { method: "PATCH", json });
      else await api(`/api/houses/${houseId}/expenses`, { method: "POST", json });
      s.close();
      toast(existing ? "Expense saved" : `Expense added · ${fmtMoney(cents)}`);
      done();
    } catch (e2) {
      err.textContent = errorMessage(e2);
      save.disabled = false;
    }
  } },
    h("h2", null, existing ? "Edit expense" : "Add expense"),
    field("What for?", what),
    h("div", { class: "two" }, field("Amount ($)", amount), field("Date", date)),
    err, save,
    existing && h("button", { class: "btn danger block", type: "button", style: "margin-top:10px", onclick: async () => {
      if (!confirm(`Remove this ${fmtMoney(existing.amount_cents)} expense?`)) return;
      await api(`/api/expenses/${existing.id}`, { method: "DELETE" });
      s.close();
      toast("Expense removed");
      done();
    } }, "Remove expense")));
  if (!existing) setTimeout(() => what.focus(), 50);
}

export function stat(label: string, cents: number) {
  return h("div", { class: "stat" }, h("div", { class: "stat-label" }, label), h("div", { class: "stat-value" }, fmtMoney(cents)));
}

export default async function house(root: HTMLElement, params: Record<string, string>) {
  const hid = Number(params.id);
  const [x, settings, log, cal] = await Promise.all([
    api<House>(`/api/houses/${hid}`),
    api<Settings>("/api/settings"),
    api<EntriesResp>(`/api/houses/${hid}/entries?limit=${PAGE}`),
    api<Occ[]>(`/api/calendar?from=${new Date(Date.now() - 31 * 864e5).toLocaleDateString("en-CA")}&to=${new Date(Date.now() + 30 * 864e5).toLocaleDateString("en-CA")}`),
  ]);
  const tz = settings.timezone;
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
    // --- check in ---
    main.append(h("div", { class: "spacer" }));
    main.append(h("button", { class: "btn primary clock-btn", onclick: async (e: Event) => {
      (e.currentTarget as HTMLButtonElement).disabled = true;
      try {
        const entry = await api<Entry>(`/api/houses/${hid}/check-in`, { method: "POST" });
        toast(`Checked in · ${fmtMoney(entry.amount_cents)} added`, { label: "Undo", run: async () => {
          try {
            await api(`/api/entries/${entry.id}`, { method: "DELETE" });
            toast("Check-in removed");
          } catch (err) { toast(errorMessage(err)); }
          refresh();
        } });
      } catch (err) { toast(errorMessage(err)); }
      refresh();
    } }, icon("check", 24), `Check in · ${fmtMoney(settings.rate_cents)}`));
  }

  // --- money ---
  const t = log.totals;
  main.append(h("div", { class: "totals" }, stat("Owed", t.owed_cents), stat("This month", t.month_cents), stat("All time", t.all_time_cents)));
  const moneyBtns = h("div", { class: "btn-row", style: "margin-top:0" });
  if (t.owed_cents > 0) {
    moneyBtns.append(h("button", { class: "btn primary", onclick: async (e: Event) => {
      if (!confirm(`Mark ${fmtMoney(t.owed_cents)} paid by ${x.name}?`)) return;
      (e.currentTarget as HTMLButtonElement).disabled = true;
      try {
        const p = await api<Payment>(`/api/houses/${hid}/mark-paid`, { method: "POST" });
        toast(`Marked ${fmtMoney(p.amount_cents)} paid`);
      } catch (err) { toast(errorMessage(err)); }
      refresh();
    } }, "Mark paid"));
  }
  if (!x.archived) moneyBtns.append(h("button", { class: "btn", onclick: () => expenseSheet(hid, tz, null, refresh) }, "Add expense"));
  if (moneyBtns.childElementCount) main.append(moneyBtns);

  // --- upcoming ---
  const mine = cal.filter((o) => o.house_id === hid && !o.done_at).slice(0, 5);
  main.append(h("h2", { class: "section-title" }, "Coming up"));
  main.append(h("div", { class: "card list" },
    mine.map((o) => occRow(o, tz, { showHouse: false, showDate: true, onChange: refresh })),
    !x.archived && h("a", { class: "row", href: `#/task/new?house=${hid}` }, icon("plus", 20), h("div", { class: "row-main row-title", style: "color:var(--accent)" }, "Add a reminder or job"))));

  // --- work log: check-ins, payments and expenses, newest first ---
  main.append(h("h2", { class: "section-title" }, "Work log"));
  const logList = h("div", { class: "card list" });
  const entryRow = (e: Entry) =>
    h("a", { class: "row", href: `#/entry/${e.id}`, style: "align-items:flex-start" },
      h("div", { class: "row-main" },
        h("div", { class: "row-title" }, `${fmtDate(e.start_at, tz)} · ${fmtTime(e.start_at, tz)} · ${fmtMoney(e.amount_cents)}`),
        e.note && h("div", { class: "note" }, e.note),
        e.photos.length > 0 && h("div", { class: "thumbs" }, e.photos.map((p) => h("img", { src: p.url, alt: "Photo", loading: "lazy" })))),
      h("span", { class: "row-chev" }, icon("chevron", 18)));
  const paymentRow = (p: Payment) =>
    h("div", { class: "row paid-row" },
      h("div", { class: "row-main row-title" }, `Paid ${fmtMoney(p.amount_cents)} · ${fmtDate(p.paid_at, tz, { month: "short", day: "numeric" })}`),
      h("button", { class: "btn small", onclick: async () => {
        if (!confirm(`Remove this ${fmtMoney(p.amount_cents)} payment? It will count as owed again.`)) return;
        try {
          await api(`/api/payments/${p.id}`, { method: "DELETE" });
          toast("Payment removed");
        } catch (err) { toast(errorMessage(err)); }
        refresh();
      } }, "Remove"));
  const expenseRow = (x2: Expense) =>
    h("button", { class: "row expense-row", type: "button", onclick: () => expenseSheet(hid, tz, x2, refresh) },
      h("div", { class: "row-main" },
        h("div", { class: "row-title" }, `Expense · ${x2.description} · ${fmtMoney(x2.amount_cents)}`),
        h("div", { class: "row-sub" }, fmtDate(x2.spent_at, tz))),
      h("span", { class: "row-chev" }, icon("chevron", 18)));

  // Check-ins come in pages; payments and expenses all arrive at once and are slotted in by date.
  type Item = { at: string; el: () => HTMLElement };
  const others: Item[] = [
    ...log.payments.map((p) => ({ at: p.paid_at, el: () => paymentRow(p) })),
    ...log.expenses.map((e) => ({ at: e.spent_at, el: () => expenseRow(e) })),
  ];
  let shownUntil = "9999";
  const appendPage = (entries: Entry[], last: boolean) => {
    const floor = last ? "" : entries.at(-1)?.start_at ?? "";
    const items: Item[] = [
      ...entries.map((e) => ({ at: e.start_at, el: () => entryRow(e) })),
      ...others.filter((o) => o.at < shownUntil && o.at >= floor),
    ].sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
    logList.append(...items.map((i) => i.el()));
    shownUntil = floor;
  };
  appendPage(log.entries, log.entries.length < PAGE);
  if (!logList.childElementCount) logList.append(h("div", { class: "empty" }, "No check-ins yet."));
  main.append(logList);

  let oldest = log.entries.at(-1)?.start_at;
  if (log.entries.length === PAGE) {
    const more = h("button", { class: "btn block", style: "margin-top:10px", onclick: async () => {
      const next = await api<EntriesResp>(`/api/houses/${hid}/entries?limit=${PAGE}&before=${encodeURIComponent(oldest!)}`);
      const last = next.entries.length < PAGE;
      appendPage(next.entries, last);
      oldest = next.entries.at(-1)?.start_at ?? oldest;
      if (last) more.remove();
    } }, "Load more");
    main.append(more);
  }

  main.append(h("div", { class: "btn-row" },
    h("a", { class: "btn", href: `#/house/${hid}/entry/new` }, "Add past check-in"),
    h("a", { class: "btn", href: `#/house/${hid}/edit` }, "Edit house")));

  root.append(header(x.name, { back: "#/houses" }), main);
}
