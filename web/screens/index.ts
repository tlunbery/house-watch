import type { Screen } from "../main";
import home from "./home";
import houses from "./houses";
import house from "./house";
import houseForm from "./house-form";
import entryForm from "./entry-form";

const map: Record<string, Screen> = {
  home,
  houses,
  house,
  "house-new": houseForm,
  "house-edit": houseForm,
  entry: entryForm,
  "entry-new": entryForm,
};
export default map;
