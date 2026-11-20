import { TZDate } from "@date-fns/tz";

const MS_PER_DAY = 86_400_000;
export const WEEKDAY_CHARS = ["一", "二", "三", "四", "五", "六", "日"];

/** Splits "a-b-c" or "a:b" into numbers; missing parts become 0. */
function nums(s: string, sep: string): number[] {
  return s.split(sep).map((p) => Number(p) || 0);
}

const pad = (n: number): string => String(n).padStart(2, "0");

/** Parses "YYYY-MM-DD" into UTC midnight ms (time zone independent). */
function dateToUtcMs(date: string): number {
  const [y = 0, m = 1, d = 1] = nums(date, "-");
  return Date.UTC(y, m - 1, d);
}

function utcMsToDate(ms: number): string {
  const d = new Date(ms);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

/** Wall-clock date and time in `tz` to a UTC instant in ms. */
export function localToUtcMs(date: string, time: string, tz: string): number {
  const [y = 0, m = 1, d = 1] = nums(date, "-");
  const [h = 0, min = 0] = nums(time, ":");
  return new TZDate(y, m - 1, d, h, min, 0, tz).getTime();
}

function isoWeekday(jsDay: number): number {
  return jsDay === 0 ? 7 : jsDay;
}

/** Local date, time and ISO weekday (1 = Monday) of an instant in `tz`. */
export function utcMsToLocal(
  ms: number,
  tz: string,
): { date: string; time: string; weekday: number } {
  const z = new TZDate(ms, tz);
  return {
    date: `${z.getFullYear()}-${pad(z.getMonth() + 1)}-${pad(z.getDate())}`,
    time: `${pad(z.getHours())}:${pad(z.getMinutes())}`,
    weekday: isoWeekday(z.getDay()),
  };
}

/** ISO weekday (1 = Monday ... 7 = Sunday) of a "YYYY-MM-DD" date. */
export function weekdayOf(date: string): number {
  return isoWeekday(new Date(dateToUtcMs(date)).getUTCDay());
}

export function addDays(date: string, n: number): string {
  return utcMsToDate(dateToUtcMs(date) + n * MS_PER_DAY);
}

/** Monday of the ISO week containing `date`. */
export function mondayOf(date: string): string {
  return addDays(date, 1 - weekdayOf(date));
}

export function todayIn(tz: string, now: number = Date.now()): string {
  return utcMsToLocal(now, tz).date;
}

/** The app's time zone: the one the runtime reports (expected Asia/Taipei). */
export function appTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone;
}

/**
 * 1-based semester week, counted from the Monday of the start's week; null
 * when unset, before that week, or (if `semesterEnd` is given) after the
 * week containing the end.
 */
/** Whether classes meet on `date`: semester dates are optional, and each bound applies only when set. */
export function inTerm(
  date: string,
  semesterStart: string | null,
  semesterEnd: string | null,
): boolean {
  return (
    (semesterStart === null || date >= semesterStart) &&
    (semesterEnd === null || date <= semesterEnd)
  );
}

export function semesterWeek(
  date: string,
  semesterStart: string | null,
  semesterEnd?: string | null,
): number | null {
  if (!semesterStart) return null;
  const monday = mondayOf(date);
  const startMonday = mondayOf(semesterStart);
  if (monday < startMonday) return null;
  if (semesterEnd && monday > mondayOf(semesterEnd)) return null;
  const days = (dateToUtcMs(monday) - dateToUtcMs(startMonday)) / MS_PER_DAY;
  return Math.floor(days / 7) + 1;
}

/** "HH:MM–HH:MM" in local time. */
export function formatTimeRange(
  start: number,
  end: number,
  tz: string,
): string {
  return `${utcMsToLocal(start, tz).time}–${utcMsToLocal(end, tz).time}`;
}

/** Formats a deadline as "11/20（五）23:59". */
export function formatDue(ms: number, tz: string): string {
  const { date, time, weekday } = utcMsToLocal(ms, tz);
  const [, m = 1, d = 1] = nums(date, "-");
  return `${pad(m)}/${pad(d)}（${WEEKDAY_CHARS[weekday - 1]}）${time}`;
}
