import { api, setTimezoneCache, type Settings } from "../api";
import { centsToInput, fmtMoney, parseDollars } from "../money";
import { currentSubscription, disablePush, enablePush, pushSupport } from "../push-client";
import { go } from "../router";
import { errorMessage, field, h, header, icon, toast } from "../ui";

export default async function settings(root: HTMLElement) {
  const current = await api<Settings>("/api/settings");
  const tz = current.timezone;
  setTimezoneCache(tz);
  const main = h("main");

  // --- price ---
  const price = h("input", { type: "text", inputmode: "decimal", value: centsToInput(current.rate_cents) });
  const priceErr = h("p", { class: "error", role: "alert" });
  main.append(h("h2", { class: "section-title" }, "Billing"),
    h("form", { class: "card card-pad form", onsubmit: async (e: Event) => {
      e.preventDefault();
      priceErr.textContent = "";
      const cents = parseDollars(price.value);
      if (cents === null || cents > 100_000) { priceErr.textContent = "Enter a price between $0 and $1,000"; return; }
      try {
        await api("/api/settings", { method: "PUT", json: { rate_cents: cents } });
        toast(`Price saved · ${fmtMoney(cents)}`);
      } catch (e2) { priceErr.textContent = errorMessage(e2); }
    } }, field("Price per check-in", price, "Changing it doesn't change past check-ins."), priceErr,
      h("button", { class: "btn block", type: "submit" }, "Save price")));

  // --- notifications ---
  const notif = h("div", { class: "card card-pad" });
  const renderNotif = async () => {
    const support = pushSupport();
    const sub = await currentSubscription().catch(() => null);
    notif.replaceChildren(h("div", { class: "row-title" }, icon("bell", 20), " Notifications"));
    if (support === "needs-install") {
      notif.append(h("p", null, "To get reminders on this iPhone, add House Watch to your Home Screen first:"),
        h("ol", { class: "steps" },
          h("li", null, "In Safari, tap the Share button (the square with an arrow)."),
          h("li", null, "Choose ", h("strong", null, "Add to Home Screen"), ", then ", h("strong", null, "Add"), "."),
          h("li", null, "Open House Watch from your Home Screen and come back to Settings.")));
    } else if (support === "unsupported") {
      notif.append(h("p", { class: "muted" }, "This browser can't receive notifications."));
    } else if (support === "denied") {
      notif.append(h("p", null, "Notifications are blocked. Turn them on in the iPhone Settings app → Notifications → House Watch."));
    } else if (support === "granted" && sub) {
      notif.append(h("p", null, "On for this device."),
        h("div", { class: "btn-row" },
          h("button", { class: "btn", onclick: async () => {
            try {
              const r = await api<{ sent: number }>("/api/push/test", { method: "POST" });
              toast(r.sent ? "Test sent. It should arrive in a few seconds." : "No device received it. Try turning notifications off and on.");
            } catch (e) { toast(errorMessage(e)); }
          } }, "Send test"),
          h("button", { class: "btn", onclick: async () => { await disablePush(); toast("Notifications off"); renderNotif(); } }, "Turn off")));
    } else {
      notif.append(h("p", null, "Get a notification when something needs attention."),
        h("button", { class: "btn primary block", onclick: async () => {
          try {
            const r = await enablePush();
            toast(r === "granted" ? "Notifications on" : r === "denied" ? "Notifications were not allowed" : "Not available here");
          } catch (e) { toast(errorMessage(e)); }
          renderNotif();
        } }, "Turn on notifications"));
    }
  };
  await renderNotif();
  main.append(h("h2", { class: "section-title" }, "Reminders"), notif);

  // --- time zone ---
  const zones: string[] = (Intl as any).supportedValuesOf?.("timeZone") ?? [tz];
  if (!zones.includes(tz)) zones.unshift(tz);
  const select = h("select", null, zones.map((z) => h("option", { value: z }, z.replace(/_/g, " "))));
  select.value = tz;
  select.addEventListener("change", async () => {
    try {
      await api("/api/settings", { method: "PUT", json: { timezone: select.value } });
      setTimezoneCache(select.value);
      toast("Time zone saved");
    } catch (e) { toast(errorMessage(e)); }
  });
  const deviceTz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  main.append(h("h2", { class: "section-title" }, "Time zone"),
    h("div", { class: "card card-pad" }, field("Reminder times use", select),
      deviceTz && deviceTz !== tz && h("div", { class: "spacer" }),
      deviceTz && deviceTz !== tz && h("button", { class: "btn block", onclick: () => { select.value = deviceTz; select.dispatchEvent(new Event("change")); go("#/settings"); } },
        `Use this phone's time zone (${deviceTz.replace(/_/g, " ")})`)));

  // --- account ---
  main.append(h("h2", { class: "section-title" }, "Account"),
    h("div", { class: "card list" },
      h("a", { class: "row", href: "#/houses?archived=1" }, h("div", { class: "row-main row-title" }, "Archived houses"), icon("chevron", 18)),
      h("button", { class: "row", style: "width:100%;border-width:1px 0 0;border-style:solid;border-color:var(--line);background:none;text-align:left;cursor:pointer;color:var(--danger)", onclick: async () => {
        await api("/api/logout", { method: "POST" }).catch(() => {});
        go("#/login");
      } }, h("div", { class: "row-main row-title" }, "Sign out"))));

  root.append(header("Settings"), main);
}
