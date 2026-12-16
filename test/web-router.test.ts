import { it, expect } from "vitest";
import { route } from "../web/router";

it("parses routes with params and queries", () => {
  expect(route("#/")).toEqual({ name: "home", params: {} });
  expect(route("")).toEqual({ name: "home", params: {} });
  expect(route("#/login")).toEqual({ name: "login", params: {} });
  expect(route("#/houses")).toEqual({ name: "houses", params: {} });
  expect(route("#/house/new")).toEqual({ name: "house-new", params: {} });
  expect(route("#/house/12")).toEqual({ name: "house", params: { id: "12" } });
  expect(route("#/house/12/edit")).toEqual({ name: "house-edit", params: { id: "12" } });
  expect(route("#/house/12/entry/new")).toEqual({ name: "entry-new", params: { house: "12" } });
  expect(route("#/entry/5")).toEqual({ name: "entry", params: { id: "5" } });
  expect(route("#/calendar")).toEqual({ name: "calendar", params: {} });
  expect(route("#/task/new?house=3")).toEqual({ name: "task-new", params: { house: "3" } });
  expect(route("#/task/7")).toEqual({ name: "task", params: { id: "7" } });
  expect(route("#/settings")).toEqual({ name: "settings", params: {} });
});

it("falls back to home for unknown routes", () => {
  expect(route("#/nope")).toEqual({ name: "home", params: {} });
  expect(route("#/house/abc")).toEqual({ name: "home", params: {} });
});
