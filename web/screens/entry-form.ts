import { api, type Entry, type Settings } from "../api";
import { centsToInput, parseDollars } from "../money";
import { uploadPhoto } from "../photo";
import { go } from "../router";
import { errorMessage, field, h, header, isoToLocalInput, localInputToIso, localToday, toast } from "../ui";

/** Edit a check-in (#/entry/:id) or add a past one (#/house/:house/entry/new). */
export default async function entryForm(root: HTMLElement, params: Record<string, string>) {
  const settings = await api<Settings>("/api/settings");
  const tz = settings.timezone;
  let entry: Entry | null = null;
  if (params.id) entry = await api<Entry>(`/api/entries/${params.id}`);
  const houseId = entry ? entry.house_id : Number(params.house);
  const back = `#/house/${houseId}`;

  const start = entry ? isoToLocalInput(entry.start_at, tz) : { date: localToday(tz), time: "09:00" };
  const date = h("input", { type: "date", value: start.date, required: true });
  const time = h("input", { type: "time", value: start.time, required: true });
  const amount = h("input", { type: "text", inputmode: "decimal", required: true, value: centsToInput(entry ? entry.amount_cents : settings.rate_cents) });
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
    const startIso = localInputToIso(date.value, time.value, tz);
    const cents = parseDollars(amount.value);
    if (cents === null) { err.textContent = "Enter an amount in dollars, like 30 or 30.50"; return; }
    const json = { start_at: startIso, note: note.value, amount_cents: cents };
    save.disabled = true;
    try {
      const saved = entry
        ? await api<Entry>(`/api/entries/${entry.id}`, { method: "PATCH", json })
        : await api<Entry>(`/api/houses/${houseId}/entries`, { method: "POST", json });
      for (const f of Array.from(files.files ?? [])) await uploadPhoto(saved.id, f);
      toast("Saved");
      go(back);
    } catch (e2) {
      err.textContent = errorMessage(e2);
      save.disabled = false;
    }
  } },
    h("div", { class: "two" }, field("Date", date), field("Time", time)),
    field("Amount ($)", amount),
    field("What did you do?", note),
    photos.childElementCount ? field("Photos", photos) : null,
    field("Add photos", files),
    err, save,
    entry && h("button", { class: "btn danger block", type: "button", onclick: async () => {
      if (!confirm("Delete this check-in and its photos?")) return;
      await api(`/api/entries/${entry!.id}`, { method: "DELETE" });
      toast("Check-in deleted");
      go(back);
    } }, "Delete check-in"));

  root.append(header(entry ? "Edit check-in" : "Add past check-in", { back }), h("main", null, form));
}
