import { it, expect } from "vitest";
import { monthGrid } from "../web/calendar-grid";

it("builds a 6x7 Monday-first grid", () => {
  const g = monthGrid(2026, 12);
  expect(g).toHaveLength(6);
  expect(g.every((w) => w.length === 7)).toBe(true);
  expect(g[0][0]).toBe("2026-11-30");
  expect(g[0][1]).toBe("2026-12-01");
  expect(g[5][6]).toBe("2027-01-10");
});

it("handles a month starting on Monday", () => {
  expect(monthGrid(2026, 6)[0][0]).toBe("2026-06-01");
});
