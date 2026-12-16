/** Cents as dollars: $30, $30.50, $1,234.56; negative amounts read as a credit. */
export function fmtMoney(cents: number): string {
  const abs = Math.abs(Math.round(cents));
  const dollars = Math.floor(abs / 100).toLocaleString("en-US");
  const rest = abs % 100;
  const s = `$${dollars}${rest ? "." + String(rest).padStart(2, "0") : ""}`;
  return cents < 0 ? `Credit ${s}` : s;
}

const DOLLARS = /^(\d+(\.\d{0,2})?|\.\d{1,2})$/;

/** Typed dollars ("$12.50", "1,234", "30") as whole cents, or null if not a valid non-negative amount. */
export function parseDollars(input: string): number | null {
  const s = input.trim().replace(/^\$/, "").replace(/,/g, "");
  if (!DOLLARS.test(s)) return null;
  const [whole, frac = ""] = s.split(".");
  return Number(whole || "0") * 100 + Number(frac.padEnd(2, "0"));
}

/** Cents as a plain input value: 3000 → "30", 1250 → "12.50". */
export function centsToInput(cents: number): string {
  return cents % 100 ? (cents / 100).toFixed(2) : String(cents / 100);
}
