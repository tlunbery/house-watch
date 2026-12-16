import { api, timezone, type Entry } from "../api";
import { uploadPhoto } from "../photo";
import { go } from "../router";
import { errorMessage, field, h, header, isoToLocalInput, localInputToIso, localToday, toast } from "../ui";

/** Edit an existing visit (#/entry/:id) or add a past one (#/house/:house/entry/new). */
export default async function entryForm(root: HTMLElement, params: Record<string, string>) {
  const tz = await timezone();
  let entry: Entry | null = null;
  if (params.id) entry = await api<Entry>(`/api/entries/${params.id}`);
  const houseId = entry ? entry.house_id : Number(params.house);
  const back = `#/house/${houseId}`;

  const start = entry ? isoToLocalInput(entry.start_at, tz) : { date: localToday(tz), time: "09:00" };
  const end = entry?.end_at ? isoToLocalInput(entry.end_at, tz) : { date: start.date, time: entry ? "" : "10:00" };
  const date = h("input", { type: "date", value: start.date, required: true });
  const endDate = h("input", { type: "date", value: end.date, required: true });
  // The end date follows the start date unless he changes it (overnight stays).
  let lastStart = start.date;
  date.addEventListener("change", () => {
    if (endDate.value === lastStart) endDate.value = date.value;
    lastStart = date.value;
  });
  const t1 = h("input", { type: "time", value: start.time, required: true });
  const t2 = h("input", { type: "time", value: end.time, required: !!entry?.end_at || !entry });
  const note = h("textarea", { placeholder: "What did you do?" });
  note.value = entry?.note ?? "";
  const files = h("input", { type: "file", accept: "image/*", multiple: true });
  const err = h("p", { class: "error", role: "alert" });
  const save = h("button", { class: "btn primary block", type: "submit" }, "Save");

  const photos = h("div", { class: "thumbs" }, (entry?.photos ?? []).map((p) => {
    const wrap = h("div", { class: "thumb-wrap" }, h("img", { src: p.url, alt: "Photo" }),
      h("button", { type: "button", "aria-label": "Remove photo", onclick: async () => {
        if (!confirm("Remove this photo?")) return;
        await api(`/api/photos/${p.id}`, { method: "DELETE" });
        wrap.remove();
      } }, "×"));
    return wrap;
  }));

  const form = h("form", { class: "form", onsubmit: async (e: Event) => {
    e.preventDefault();
    err.textContent = "";
    const startIso = localInputToIso(date.value, t1.value, tz);
    let endIso: string | null = null;
    if (t2.value) endIso = localInputToIso(endDate.value || date.value, t2.value, tz);
    save.disabled = true;
    try {
      const saved = entry
        ? await api<Entry>(`/api/entries/${entry.id}`, { method: "PATCH", json: { start_at: startIso, end_at: endIso, note: note.value } })
        : await api<Entry>(`/api/houses/${houseId}/entries`, { method: "POST", json: { start_at: startIso, end_at: endIso, note: note.value } });
      for (const f of Array.from(files.files ?? [])) await uploadPhoto(saved.id, f);
      toast("Saved");
      go(back);
    } catch (e2) {
      err.textContent = errorMessage(e2);
      save.disabled = false;
    }
  } },
    h("div", { class: "two" }, field("Date", date), field("Start", t1)),
    h("div", { class: "two" }, field("End date", endDate), field("End", t2, entry && !entry.end_at ? "Leave empty while still clocked in" : undefined)),
    field("What did you do?", note),
    photos.childElementCount ? field("Photos", photos) : null,
    field("Add photos", files),
    err, save,
    entry && h("button", { class: "btn danger block", type: "button", onclick: async () => {
      if (!confirm("Delete this visit and its photos?")) return;
      await api(`/api/entries/${entry!.id}`, { method: "DELETE" });
      toast("Visit deleted");
      go(back);
    } }, "Delete visit"));

  root.append(header(entry ? "Edit visit" : "Add past visit", { back }), h("main", null, form));
}
