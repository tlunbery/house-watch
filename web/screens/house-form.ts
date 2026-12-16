import { api, type House } from "../api";
import { go } from "../router";
import { errorMessage, field, h, header } from "../ui";

export default async function houseForm(root: HTMLElement, params: Record<string, string>) {
  const editing = params.id ? await api<House>(`/api/houses/${params.id}`) : null;
  const input = (name: keyof House, attrs: Record<string, any> = {}) => {
    const el = h("input", { name, value: editing ? String(editing[name] ?? "") : "", ...attrs });
    return el;
  };
  const area = (name: keyof House, placeholder: string) => {
    const el = h("textarea", { name, placeholder });
    el.value = editing ? String(editing[name] ?? "") : "";
    return el;
  };
  const name = input("name", { required: true, placeholder: "e.g. Smith Cottage", autocapitalize: "words" });
  const address = input("address", { placeholder: "Street, town", autocomplete: "street-address" });
  const ownerName = input("owner_name", { placeholder: "Owner's name", autocapitalize: "words" });
  const ownerPhone = input("owner_phone", { type: "tel", placeholder: "Phone", autocomplete: "tel" });
  const access = area("access_notes", "Gate code, where the key is, alarm code…");
  const notes = area("notes", "Pets, plants, quirks…");
  const err = h("p", { class: "error", role: "alert" });
  const save = h("button", { class: "btn primary block", type: "submit" }, editing ? "Save" : "Add house");

  const form = h("form", { class: "form", onsubmit: async (e: Event) => {
    e.preventDefault();
    save.disabled = true;
    err.textContent = "";
    const json = { name: name.value, address: address.value, owner_name: ownerName.value, owner_phone: ownerPhone.value, access_notes: access.value, notes: notes.value };
    try {
      const x = editing
        ? await api<House>(`/api/houses/${editing.id}`, { method: "PATCH", json })
        : await api<House>("/api/houses", { method: "POST", json });
      go(`#/house/${x.id}`);
    } catch (e2) {
      err.textContent = errorMessage(e2);
      save.disabled = false;
    }
  } },
    field("Name", name),
    field("Address", address),
    h("div", { class: "two" }, field("Owner", ownerName), field("Owner's phone", ownerPhone)),
    field("Access notes", access, "Shown highlighted on the house page."),
    field("Notes", notes),
    err, save,
    editing && !editing.archived && h("button", { class: "btn danger block", type: "button", onclick: async () => {
      if (!confirm(`Archive ${editing.name}? Its history is kept and you can restore it any time.`)) return;
      await api(`/api/houses/${editing.id}`, { method: "PATCH", json: { archived: 1 } });
      go("#/houses");
    } }, "Archive house"));

  root.append(header(editing ? "Edit house" : "New house", { back: editing ? `#/house/${editing.id}` : "#/houses" }), h("main", null, form));
  if (!editing) name.focus();
}
