import { api, ApiError } from "../api";
import { go } from "../router";
import { h } from "../ui";

export default function login(root: HTMLElement) {
  const pw = h("input", { type: "password", autocomplete: "current-password", placeholder: "Password", "aria-label": "Password", required: true });
  const err = h("p", { class: "error", role: "alert" });
  const btn = h("button", { class: "btn primary block", type: "submit" }, "Sign in");
  const form = h("form", { class: "form", onsubmit: async (e: Event) => {
    e.preventDefault();
    err.textContent = "";
    btn.disabled = true;
    try {
      await api("/api/login", { method: "POST", json: { password: pw.value } });
      go("#/");
    } catch (e) {
      err.textContent = e instanceof ApiError && e.status === 401 ? "Wrong password"
        : e instanceof ApiError && e.status === 429 ? "Too many wrong tries. Wait 15 minutes, then try again."
        : "Couldn't sign in. Check your connection.";
      pw.select();
    } finally {
      btn.disabled = false;
    }
  } }, pw, btn, err);
  root.append(h("div", { class: "login" },
    h("img", { class: "logo", src: "/icons/icon-192.png", alt: "" }),
    h("h1", { class: "page-title", style: "margin-top:0" }, "House Watch"),
    h("p", { class: "page-sub" }, "Houses, hours and reminders in one place."),
    form));
  pw.focus();
}
