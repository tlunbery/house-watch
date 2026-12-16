import { api, type Occ } from "./api";
import { fmtDate, fmtTime, h, icon, toast, errorMessage } from "./ui";

/** A reminder/job row with a Done button (and undo). */
export function occRow(o: Occ, tz: string, opts: { showHouse?: boolean; onChange?: () => void; showDate?: boolean } = {}): HTMLElement {
  const when = o.done_at
    ? "Done"
    : o.overdue
      ? (o.due_date < new Date().toLocaleDateString("en-CA", { timeZone: tz }) ? `Overdue · ${fmtDate(o.due_date, tz)}` : `Overdue · ${fmtTime(o.due_at, tz)}`)
      : opts.showDate ? `${fmtDate(o.due_date, tz)} · ${fmtTime(o.due_at, tz)}` : fmtTime(o.due_at, tz);
  const cls = ["row", o.overdue && !o.done_at ? "overdue" : "", o.projected ? "projected" : "", o.done_at ? "done" : ""].join(" ");

  const doneBtn = o.id && !o.done_at
    ? h("button", { class: "done-btn" + (o.overdue ? " overdue" : ""), "aria-label": `Mark "${o.title}" done`, onclick: async (e: Event) => {
        e.preventDefault();
        e.stopPropagation();
        const btn = e.currentTarget as HTMLButtonElement;
        btn.disabled = true;
        try {
          await api(`/api/occurrences/${o.id}/done`, { method: "POST" });
          toast(`Done: ${o.title}`, { label: "Undo", run: async () => {
            await api(`/api/occurrences/${o.id}/undo`, { method: "POST" }).catch(() => toast("Couldn't undo"));
            opts.onChange?.();
          } });
          opts.onChange?.();
        } catch (err) {
          btn.disabled = false;
          toast(errorMessage(err));
        }
      } }, icon("check", 22))
    : null;

  return h("a", { class: cls, href: `#/task/${o.task_id}` },
    h("div", { class: "row-main" },
      h("div", { class: "row-title" }, o.title),
      h("div", { class: "row-sub" }, [opts.showHouse !== false ? o.house_name : null, when].filter(Boolean).join(" · "))),
    doneBtn ?? h("span", { class: "row-chev" }, icon("chevron", 18)));
}

export function elapsed(startIso: string): number {
  return Math.max(0, Math.round((Date.now() - Date.parse(startIso)) / 60_000));
}
