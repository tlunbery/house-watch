// Pure date/time helpers. Local dates are "YYYY-MM-DD", local times "HH:MM",
// instants are UTC ISO strings. Calendar arithmetic uses day numbers (days since
// 1970-01-01) so it never depends on the runtime's own time zone.

export type RepeatKind = "none" | "days" | "weekly" | "monthly";
export type Remind = "none" | "at" | "1h" | "morning" | "day_before";
export type Schedule = {
  start_date: string;
  time_of_day: string;
  repeat_kind: RepeatKind;
  repeat_every: number;
  repeat_weekdays: string;
};

const DAY_MS = 86_400_000;
const MAX_EXPAND = 400;

// ---------- date <-> day number ----------

export function toDay(date: string): number {
  const [y, m, d] = date.split("-").map(Number);
  return Math.floor(Date.UTC(y, m - 1, d) / DAY_MS);
}

export function fromDay(day: number): string {
  return new Date(day * DAY_MS).toISOString().slice(0, 10);
}

export function addDays(date: string, n: number): string {
  return fromDay(toDay(date) + n);
}

/** 0 = Sunday … 6 = Saturday */
export function weekday(date: string): number {
  return (toDay(date) + 4) % 7; // 1970-01-01 was a Thursday
}

export function weekStart(date: string): string {
  return addDays(date, -((weekday(date) + 6) % 7));
}

export function monthStart(date: string): string {
  return date.slice(0, 8) + "01";
}

function daysInMonth(y: number, m0: number): number {
  return new Date(Date.UTC(y, m0 + 1, 0)).getUTCDate();
}

// ---------- time zones ----------

const fmtCache = new Map<string, Intl.DateTimeFormat>();
function fmt(tz: string): Intl.DateTimeFormat {
  let f = fmtCache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", {
      timeZone: tz, hourCycle: "h23",
      year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit",
    });
    fmtCache.set(tz, f);
  }
  return f;
}

/** The wall-clock time in `tz` at `utcMs`, expressed as if it were a UTC timestamp. */
function wallMs(utcMs: number, tz: string): number {
  const p: Record<string, number> = {};
  for (const part of fmt(tz).formatToParts(new Date(utcMs))) {
    if (part.type !== "literal") p[part.type] = Number(part.value);
  }
  return Date.UTC(p.year, p.month - 1, p.day, p.hour % 24, p.minute, p.second);
}

export function isValidTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/** Local date + time in `tz` → UTC ISO. Times in a DST gap move forward; ambiguous times take the earlier instant. */
export function localToUtc(date: string, time: string, tz: string): string {
  const [y, mo, d] = date.split("-").map(Number);
  const [h, mi] = time.split(":").map(Number);
  const wanted = Date.UTC(y, mo - 1, d, h, mi);
  const t1 = wanted - (wallMs(wanted, tz) - wanted);
  const t2 = wanted - (wallMs(t1, tz) - t1);
  const matches = [t1, t2].filter((t) => wallMs(t, tz) === wanted);
  const t = matches.length ? Math.min(...matches) : Math.max(t1, t2);
  return new Date(t).toISOString();
}

export function utcToLocalDate(iso: string, tz: string): string {
  return new Date(wallMs(Date.parse(iso), tz)).toISOString().slice(0, 10);
}

export function utcToLocalTime(iso: string, tz: string): string {
  return new Date(wallMs(Date.parse(iso), tz)).toISOString().slice(11, 16);
}

// ---------- recurrence ----------

function weekdaySet(s: Schedule): Set<number> {
  const days = s.repeat_weekdays
    .split(",")
    .map((x) => x.trim())
    .filter((x) => /^[0-6]$/.test(x))
    .map(Number);
  return new Set(days.length ? days : [weekday(s.start_date)]);
}

/** First scheduled local date strictly after `after`, or null if there is none. */
export function nextDueDate(s: Schedule, after: string): string | null {
  const start = toDay(s.start_date);
  const a = toDay(after);
  const n = Math.max(1, Math.floor(s.repeat_every || 1));

  switch (s.repeat_kind) {
    case "none":
      return start > a ? s.start_date : null;

    case "days": {
      if (a < start) return s.start_date;
      const k = Math.floor((a - start) / n) + 1;
      return fromDay(start + k * n);
    }

    case "weekly": {
      const set = weekdaySet(s);
      const startWeek = toDay(weekStart(s.start_date));
      const from = Math.max(a + 1, start);
      for (let d = from; d < from + 7 * n + 7; d++) {
        const date = fromDay(d);
        const weeks = (toDay(weekStart(date)) - startWeek) / 7;
        if (set.has(weekday(date)) && weeks % n === 0) return date;
      }
      return null;
    }

    case "monthly": {
      const [sy, sm, sd] = s.start_date.split("-").map(Number);
      const startIdx = sy * 12 + (sm - 1);
      const [ay, am] = after.split("-").map(Number);
      let idx = Math.max(startIdx, ay * 12 + (am - 1));
      idx += (n - ((idx - startIdx) % n)) % n; // align to the interval
      for (let i = 0; i < 3; i++, idx += n) {
        const y = Math.floor(idx / 12);
        const m0 = idx % 12;
        const day = Math.min(sd, daysInMonth(y, m0));
        const date = `${y}-${String(m0 + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
        if (toDay(date) > a) return date;
      }
      return null;
    }
  }
  return null;
}

/** First scheduled local date on or after `onOrAfter`. */
export function firstDueDate(s: Schedule, onOrAfter: string): string | null {
  return nextDueDate(s, addDays(onOrAfter, -1));
}

/** All scheduled dates in [from, to], at most 400. */
export function expandDates(s: Schedule, from: string, to: string): string[] {
  const out: string[] = [];
  const end = toDay(to);
  let d = firstDueDate(s, from);
  while (d && toDay(d) <= end && out.length < MAX_EXPAND) {
    out.push(d);
    d = nextDueDate(s, d);
  }
  return out;
}

// ---------- reminders ----------

export function remindAt(dueDate: string, time: string, remind: Remind, tz: string): string | null {
  switch (remind) {
    case "at":
      return localToUtc(dueDate, time, tz);
    case "1h":
      return new Date(Date.parse(localToUtc(dueDate, time, tz)) - 3_600_000).toISOString();
    case "morning":
      return localToUtc(dueDate, "08:00", tz);
    case "day_before":
      return localToUtc(addDays(dueDate, -1), "18:00", tz);
    default:
      return null;
  }
}
