import { addDays, localToUtcMs, mondayOf, weekdayOf } from "./time";

/** Date phrase from the capture model. Weekday 1 is Monday, 7 is Sunday. */
export type DuePhrase = {
  date?: string;
  weekOffset?: number;
  week?: number;
  weekday?: number;
  dayOffset?: number;
  time?: string;
};

export type DateContext = {
  today: string;
  semesterStart: string | null;
  tz: string;
};

const NONE = { due: null, relative: false } as const;

const isInt = (n: unknown): n is number => Number.isInteger(n);

function isRealDate(date: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const probe = new Date(Date.UTC(y, mo - 1, d));
  return (
    probe.getUTCFullYear() === y &&
    probe.getUTCMonth() === mo - 1 &&
    probe.getUTCDate() === d
  );
}

function isTime(time: string): boolean {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(time);
}

const isWeekday = (n: unknown): n is number => isInt(n) && n >= 1 && n <= 7;

/**
 * Resolves a model date phrase to a UTC instant. Precedence when several forms
 * are set: date, week+weekday, weekOffset+weekday, dayOffset. No time means
 * 23:59 local. `relative` is true for dayOffset and weekOffset phrases.
 */
export function resolveDue(
  p: DuePhrase | null,
  ctx: DateContext,
): { due: string | null; relative: boolean } {
  if (!p) return NONE;
  if (p.time != null && !isTime(p.time)) return NONE;

  let date: string;
  let relative = false;
  if (p.date != null) {
    if (!isRealDate(p.date)) return NONE;
    date = p.date;
  } else if (p.week != null && p.weekday != null) {
    if (!ctx.semesterStart || !isInt(p.week) || p.week < 1) return NONE;
    if (!isWeekday(p.weekday)) return NONE;
    date = addDays(
      mondayOf(ctx.semesterStart),
      (p.week - 1) * 7 + p.weekday - 1,
    );
  } else if (p.weekOffset != null && p.weekday != null) {
    if (!isInt(p.weekOffset) || !isWeekday(p.weekday)) return NONE;
    date = addDays(mondayOf(ctx.today), p.weekOffset * 7 + p.weekday - 1);
    relative = true;
  } else if (p.dayOffset != null) {
    if (!isInt(p.dayOffset)) return NONE;
    date = addDays(ctx.today, p.dayOffset);
    relative = true;
  } else {
    return NONE;
  }

  const ms = localToUtcMs(date, p.time ?? "23:59", ctx.tz);
  return { due: new Date(ms).toISOString(), relative };
}

/** UTC instant of the earliest session on `date`'s weekday, or null. */
export function classStartOn(
  date: string,
  sessions: Array<{ id?: string; weekday: number; startTime: string }>,
  tz: string,
): string | null {
  const weekday = weekdayOf(date);
  const first = sessions
    .filter((s) => s.weekday === weekday)
    .map((s) => s.startTime)
    .sort()[0];
  return first ? new Date(localToUtcMs(date, first, tz)).toISOString() : null;
}
