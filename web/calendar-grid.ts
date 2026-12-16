const DAY = 86_400_000;
const iso = (t: number) => new Date(t).toISOString().slice(0, 10);

/** 6 weeks × 7 days of YYYY-MM-DD covering `month` (1–12), weeks starting Monday. */
export function monthGrid(year: number, month: number): string[][] {
  const first = Date.UTC(year, month - 1, 1);
  const dow = (new Date(first).getUTCDay() + 6) % 7; // 0 = Monday
  const start = first - dow * DAY;
  return Array.from({ length: 6 }, (_, w) => Array.from({ length: 7 }, (_, d) => iso(start + (w * 7 + d) * DAY)));
}
