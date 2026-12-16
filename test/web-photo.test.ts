import { it, expect } from "vitest";
import { fitWithin } from "../web/photo";

it("scales large photos down to fit, keeping proportions", () => {
  expect(fitWithin(4032, 3024, 1600)).toEqual({ w: 1600, h: 1200 });
  expect(fitWithin(3024, 4032, 1600)).toEqual({ w: 1200, h: 1600 });
});

it("leaves small photos alone", () => {
  expect(fitWithin(800, 600, 1600)).toEqual({ w: 800, h: 600 });
});
