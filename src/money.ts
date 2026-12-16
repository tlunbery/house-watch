import { addDays, localToUtc, monthStart, utcToLocalDate } from "./time";

export type Totals = { owed_cents: number; month_cents: number; all_time_cents: number };

/**
 * Money totals for one house, or every house (archived included) when `houseId` is null.
 * Charges are check-ins plus expenses; owed is charges minus payments (for all houses, the sum of houses that owe).
 * "This month" is the current calendar month in the settings time zone.
 */
export async function houseTotals(db: D1Database, houseId: number | null, tz: string, nowIso: string): Promise<Totals> {
  const first = monthStart(utcToLocalDate(nowIso, tz));
  const monthFrom = localToUtc(first, "00:00", tz);
  const monthTo = localToUtc(monthStart(addDays(first, 31)), "00:00", tz);
  const where = houseId === null ? "" : "WHERE house_id = ?";
  const args = houseId === null ? [] : [houseId];
  const [charges, paid] = await db.batch<{ total: number; month: number }>([
    db.prepare(
      `SELECT COALESCE(SUM(amount_cents), 0) AS total,
              COALESCE(SUM(CASE WHEN at >= ? AND at < ? THEN amount_cents ELSE 0 END), 0) AS month
       FROM (SELECT house_id, amount_cents, start_at AS at FROM time_entries
             UNION ALL SELECT house_id, amount_cents, spent_at AS at FROM expenses) ${where}`,
    ).bind(monthFrom, monthTo, ...args),
    db.prepare(`SELECT COALESCE(SUM(amount_cents), 0) AS total, 0 AS month FROM payments ${where}`).bind(...args),
  ]);
  const c = charges.results[0];
  // Across houses, one homeowner's credit must not hide what another owes: count only positive balances.
  const owed = houseId === null
    ? [...(await owedByHouse(db)).values()].reduce((sum, o) => sum + Math.max(0, o), 0)
    : c.total - paid.results[0].total;
  return { owed_cents: owed, month_cents: c.month, all_time_cents: c.total };
}

/** Owed per house id (houses with no charges or payments are absent). */
export async function owedByHouse(db: D1Database): Promise<Map<number, number>> {
  const { results } = await db.prepare(
    `SELECT house_id, SUM(amount_cents) AS owed FROM (
       SELECT house_id, amount_cents FROM time_entries
       UNION ALL SELECT house_id, amount_cents FROM expenses
       UNION ALL SELECT house_id, -amount_cents FROM payments)
     GROUP BY house_id`,
  ).all<{ house_id: number; owed: number }>();
  return new Map(results.map((r) => [r.house_id, r.owed]));
}
