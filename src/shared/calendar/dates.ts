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

const pad = (n: number) => String(n).padStart(2, "0");

export function fromMinutes(m: number): string {
  return `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;
}

/** Weekday names for 週日 ... 週六, indexed like `dayOfWeek`. */
export const WEEKDAYS = "日一二三四五六";

/** The last minute of a day, as minutes since midnight. */
export const LAST_MINUTE = 23 * 60 + 59;

/** How long a 步驟 is scheduled for when it has no 預估時間. */
export const DEFAULT_STEP_MINUTES = 60;

/** Today's date in the computer's local time, as "YYYY-MM-DD". */
export function localToday(now: Date = new Date()): string {
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/** Minutes since local midnight. */
export function localMinutes(now: Date = new Date()): number {
  return now.getHours() * 60 + now.getMinutes();
}

/** A 截止 as the student reads it: "12/5 23:59", or 沒有截止. */
export function dueLabel(due: string | null): string {
  if (!due) return "沒有截止";
  const [date, time] = due.split("T") as [string, string];
  const [, m, d] = date.split("-").map(Number);
  return `${m}/${d} ${time}`;
}

/** A local time stamp for file names, as "yyyyMMdd-HHmmss". */
export function fileStamp(d: Date): string {
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
}
