import { api, timezone, type House, type Task } from "../api";
import { go } from "../router";
import { errorMessage, field, h, header, localToday, toast } from "../ui";

const WEEKDAYS: [number, string][] = [[1, "Mon"], [2, "Tue"], [3, "Wed"], [4, "Thu"], [5, "Fri"], [6, "Sat"], [0, "Sun"]];
const REMINDS: [Task["remind"], string][] = [
  ["morning", "Morning of (8:00 AM)"],
  ["at", "At the time"],
  ["1h", "1 hour before"],
  ["day_before", "Day before (6:00 PM)"],
  ["none", "No reminder"],
];

function select<T extends string>(options: [T, string][], value: T): HTMLSelectElement {
  const el = h("select", null, options.map(([v, label]) => h("option", { value: v }, label)));
  el.value = value;
  return el;
}

export default async function taskForm(root: HTMLElement, params: Record<string, string>) {
  const [tz, houses, task] = await Promise.all([
    timezone(),
    api<House[]>("/api/houses"),
    params.id ? api<Task>(`/api/tasks/${params.id}`) : Promise.resolve(null),
  ]);
  const back = task ? `#/house/${task.house_id}` : params.house ? `#/house/${params.house}` : "#/calendar";

  if (!houses.length && !task) {
    root.append(header("New reminder", { back }), h("main", null, h("div", { class: "card" }, h("div", { class: "empty" },
      h("strong", null, "Add a house first"), "Reminders belong to a house.", h("div", { class: "spacer" }),
      h("a", { class: "btn primary", href: "#/house/new" }, "Add a house")))));
    return;
  }

  const house = h("select", null, houses.map((x) => h("option", { value: String(x.id) }, x.name)));
  house.value = String(task?.house_id ?? params.house ?? houses[0]?.id ?? "");
  if (task && !houses.some((x) => x.id === task.house_id)) house.append(h("option", { value: String(task.house_id) }, "(archived house)")), (house.value = String(task.house_id));
  const title = h("input", { value: task?.title ?? "", placeholder: "e.g. Water plants, check mail", required: true, maxlength: 200 });
  const notes = h("textarea", { placeholder: "Details (optional)" });
  notes.value = task?.notes ?? "";
  const date = h("input", { type: "date", value: task?.start_date ?? params.date ?? localToday(tz), required: true });
  const time = h("input", { type: "time", value: task?.time_of_day ?? "09:00", required: true });

  const repeat = select<string>([["none", "Doesn't repeat"], ["days", "Every few days"], ["weekly", "Weekly"], ["monthly", "Monthly"]], task?.repeat_kind ?? "none");
  const every = h("input", { type: "number", min: 1, max: 365, inputmode: "numeric", value: String(task?.repeat_every ?? (task?.repeat_kind === "days" ? 1 : 2)) });
  const picked = new Set((task?.repeat_weekdays ?? "").split(",").filter(Boolean).map(Number));
  const chips = h("div", { class: "chips", role: "group", "aria-label": "Days of the week" }, WEEKDAYS.map(([n, label]) => {
    const b = h("button", { type: "button", class: "chip" + (picked.has(n) ? " on" : ""), "aria-pressed": String(picked.has(n)), onclick: () => {
      picked.has(n) ? picked.delete(n) : picked.add(n);
      b.classList.toggle("on", picked.has(n));
      b.setAttribute("aria-pressed", String(picked.has(n)));
    } }, label);
    return b;
  }));
  const repeatDetail = h("div");
  const monthHint = h("p", { class: "field-hint" });
  const showRepeat = () => {
    const kind = repeat.value;
    if (kind === "days") repeatDetail.replaceChildren(field("Every how many days?", every));
    else if (kind === "weekly") repeatDetail.replaceChildren(field("On", chips, "Leave empty to repeat on the start date's weekday."));
    else if (kind === "monthly") {
      const day = Number(date.value.slice(8));
      monthHint.textContent = `On day ${day} of each month${day > 28 ? " (or the last day in shorter months)" : ""}.`;
      repeatDetail.replaceChildren(monthHint);
    } else repeatDetail.replaceChildren();
  };
  repeat.addEventListener("change", showRepeat);
  date.addEventListener("change", showRepeat);
  showRepeat();

  const remind = select(REMINDS, task?.remind ?? "morning");
  const err = h("p", { class: "error", role: "alert" });
  const save = h("button", { class: "btn primary block", type: "submit" }, task ? "Save" : "Add reminder");

  const form = h("form", { class: "form", onsubmit: async (e: Event) => {
    e.preventDefault();
    err.textContent = "";
    save.disabled = true;
    const kind = repeat.value as Task["repeat_kind"];
    const json = {
      house_id: Number(house.value), title: title.value, notes: notes.value, start_date: date.value, time_of_day: time.value,
      repeat_kind: kind, repeat_every: kind === "days" ? Math.max(1, Number(every.value) || 1) : 1,
      repeat_weekdays: kind === "weekly" ? [...picked].sort().join(",") : "", remind: remind.value,
    };
    try {
      const saved = task
        ? await api<Task>(`/api/tasks/${task.id}`, { method: "PATCH", json })
        : await api<Task>("/api/tasks", { method: "POST", json });
      toast(task ? "Saved" : "Reminder added");
      go(`#/house/${saved.house_id}`);
    } catch (e2) {
      err.textContent = errorMessage(e2);
      save.disabled = false;
    }
  } },
    field("House", house),
    field("What needs doing?", title),
    h("div", { class: "two" }, field(task ? "Starts" : "Date", date), field("Time", time)),
    field("Repeat", repeat),
    repeatDetail,
    field("Remind me", remind),
    field("Notes", notes),
    err, save,
    task && h("div", { class: "btn-row" },
      h("button", { class: "btn", type: "button", onclick: async () => {
        await api(`/api/tasks/${task.id}`, { method: "PATCH", json: { active: task.active ? 0 : 1 } });
        toast(task.active ? "Paused" : "Resumed");
        go(back);
      } }, task.active ? "Pause" : "Resume"),
      h("button", { class: "btn danger", type: "button", onclick: async () => {
        if (!confirm(`Delete "${task.title}"? This removes it from the calendar.`)) return;
        await api(`/api/tasks/${task.id}`, { method: "DELETE" });
        toast("Deleted");
        go(back);
      } }, "Delete")));

  root.append(header(task ? (task.active ? "Edit reminder" : "Edit reminder (paused)") : "New reminder", { back }), h("main", null, form));
  if (!task) title.focus();
}
