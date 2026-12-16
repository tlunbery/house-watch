import { it, expect } from "vitest";
import { fmtMoney, parseDollars } from "../web/money";

it("formats cents as dollars", () => {
  expect(fmtMoney(3000)).toBe("$30");
  expect(fmtMoney(3050)).toBe("$30.50");
  expect(fmtMoney(0)).toBe("$0");
  expect(fmtMoney(123456)).toBe("$1,234.56");
  expect(fmtMoney(-3000)).toBe("Credit $30");
});

it("parses typed dollars into cents", () => {
  expect(parseDollars("30")).toBe(3000);
  expect(parseDollars("$12.5")).toBe(1250);
  expect(parseDollars(" 1,234.56 ")).toBe(123456);
  expect(parseDollars("0.1")).toBe(10);
  expect(parseDollars("")).toBeNull();
  expect(parseDollars("abc")).toBeNull();
  expect(parseDollars("1.234")).toBeNull();
  expect(parseDollars("-5")).toBeNull();
});
