import { it, expect } from "vitest";
import { localToUtc, utcToLocalDate, nextDueDate, firstDueDate, expandDates, remindAt, weekStart, monthStart, type Schedule } from "../src/time";

const NY = "America/New_York";
const sched = (p: Partial<Schedule>): Schedule => ({
  start_date: "2026-12-01", time_of_day: "09:00", repeat_kind: "none", repeat_every: 1, repeat_weekdays: "", ...p,
});

it("converts local to UTC across DST", () => {
  expect(localToUtc("2026-03-07", "09:00", NY)).toBe("2026-03-07T14:00:00.000Z");
  expect(localToUtc("2026-03-09", "09:00", NY)).toBe("2026-03-09T13:00:00.000Z");
  expect(localToUtc("2026-11-02", "09:00", NY)).toBe("2026-11-02T14:00:00.000Z");
});

it("moves a nonexistent spring-forward time forward", () => {
  expect(localToUtc("2026-03-08", "02:30", NY)).toBe("2026-03-08T07:30:00.000Z");
});

it("handles other zones", () => {
  expect(localToUtc("2026-07-01", "09:00", "Europe/London")).toBe("2026-07-01T08:00:00.000Z");
  expect(localToUtc("2026-07-01", "09:00", "UTC")).toBe("2026-07-01T09:00:00.000Z");
});

it("converts UTC to local date", () => {
  expect(utcToLocalDate("2026-12-17T03:00:00.000Z", NY)).toBe("2026-12-16");
  expect(utcToLocalDate("2026-12-17T06:00:00.000Z", NY)).toBe("2026-12-17");
});

it("every 3 days from start", () => {
  const s = sched({ repeat_kind: "days", repeat_every: 3 });
  expect(nextDueDate(s, "2026-12-01")).toBe("2026-12-04");
  expect(nextDueDate(s, "2026-12-05")).toBe("2026-12-07");
  expect(nextDueDate(s, "2026-11-01")).toBe("2026-12-01");
  expect(firstDueDate(s, "2026-11-20")).toBe("2026-12-01");
  expect(firstDueDate(s, "2026-12-04")).toBe("2026-12-04");
});

it("weekly Mon/Thu", () => {
  const s = sched({ repeat_kind: "weekly", repeat_weekdays: "1,4" });
  expect(expandDates(s, "2026-12-01", "2026-12-10")).toEqual(["2026-12-03", "2026-12-07", "2026-12-10"]);
  expect(nextDueDate(s, "2026-12-03")).toBe("2026-12-07");
});

it("weekly with no weekdays uses the start date's weekday", () => {
  const s = sched({ repeat_kind: "weekly", repeat_weekdays: "" }); // 2026-12-01 is a Tuesday
  expect(expandDates(s, "2026-12-01", "2026-12-15")).toEqual(["2026-12-01", "2026-12-08", "2026-12-15"]);
});

it("monthly on the 31st clamps and recovers", () => {
  const s = sched({ start_date: "2026-01-31", repeat_kind: "monthly" });
  expect(expandDates(s, "2026-01-01", "2026-04-30")).toEqual(["2026-01-31", "2026-02-28", "2026-03-31", "2026-04-30"]);
  expect(nextDueDate(s, "2026-02-28")).toBe("2026-03-31");
});

it("one-off", () => {
  const s = sched({ start_date: "2026-12-20" });
  expect(nextDueDate(s, "2026-12-19")).toBe("2026-12-20");
  expect(nextDueDate(s, "2026-12-20")).toBeNull();
  expect(firstDueDate(s, "2026-12-20")).toBe("2026-12-20");
  expect(firstDueDate(s, "2026-12-21")).toBeNull();
});

it("caps expansion", () => {
  const s = sched({ repeat_kind: "days", repeat_every: 1, start_date: "2020-01-01" });
  expect(expandDates(s, "2020-01-01", "2030-01-01").length).toBe(400);
});

it("reminder times", () => {
  expect(remindAt("2026-12-20", "10:00", "at", NY)).toBe("2026-12-20T15:00:00.000Z");
  expect(remindAt("2026-12-20", "10:00", "1h", NY)).toBe("2026-12-20T14:00:00.000Z");
  expect(remindAt("2026-12-20", "10:00", "morning", NY)).toBe("2026-12-20T13:00:00.000Z");
  expect(remindAt("2026-12-20", "10:00", "day_before", NY)).toBe("2026-12-19T23:00:00.000Z");
  expect(remindAt("2026-12-20", "10:00", "none", NY)).toBeNull();
});

it("week starts Monday, month start", () => {
  expect(weekStart("2026-12-20")).toBe("2026-12-14");
  expect(weekStart("2026-12-14")).toBe("2026-12-14");
  expect(monthStart("2026-12-20")).toBe("2026-12-01");
});
