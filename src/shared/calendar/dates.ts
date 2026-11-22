// Plain "YYYY-MM-DD" / "HH:MM" arithmetic in UTC, so the machine's time zone never matters.

const DAY_MS = 86_400_000;

function toUtc(date: string): number {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  return Date.UTC(y, m - 1, d);
}

function fromUtc(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

export function addDays(date: string, n: number): string {
  return fromUtc(toUtc(date) + n * DAY_MS);
}

/** 0 = Sunday ... 6 = Saturday. */
export function dayOfWeek(date: string): number {
  return new Date(toUtc(date)).getUTCDay();
}

/**
 * When one occurrence of a series moves from `occurrenceDate` to `newDate` with 全部, the whole
 * series moves by the same number of days: this is its new first date.
 */
export function shiftSeriesDate(
  seriesDate: string,
  occurrenceDate: string,
  newDate: string,
): string {
  return addDays(seriesDate, daysBetween(occurrenceDate, newDate));
}

/** The first day of the week containing `date`. */
export function weekStart(date: string, weekStartsOn: 0 | 1): string {
  const back = (dayOfWeek(date) - weekStartsOn + 7) % 7;
  return addDays(date, -back);
}

export function weekDates(start: string): string[] {
  return Array.from({ length: 7 }, (_, i) => addDays(start, i));
}

/** Whole days from `a` to `b`. */
export function daysBetween(a: string, b: string): number {
  return Math.round((toUtc(b) - toUtc(a)) / DAY_MS);
}

export function toMinutes(time: string): number {
  const [h, m] = time.split(":").map(Number) as [number, number];
  return h * 60 + m;
}

export function fromMinutes(m: number): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(Math.floor(m / 60))}:${p(m % 60)}`;
}
