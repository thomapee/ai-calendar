import { addDays, mondayOf } from "@/lib/time";
import type { Interval } from "@/lib/slots";
import type { WeekEvent } from "@/lib/week-types";
import { getWeek } from "../../calendar/week";
import type { Db } from "../../db/client";
import { ToolError } from "../protocol";

export const MAX_RANGE_DAYS = 14;
export const RANGE_TOO_LONG = "查詢範圍最多 14 天";
export const MS_PER_DAY = 86_400_000;
/** Indexed by ISO weekday, 1 = Monday. */
export const WEEKDAYS = ["", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export const isDate = (s: string): boolean => DATE_RE.test(s);

/** A real calendar date "YYYY-MM-DD"; throws a ToolError otherwise. */
export function parseDate(s: string): string {
  if (!DATE_RE.test(s) || addDays(s, 0) !== s || Number.isNaN(Date.parse(s)))
    throw new ToolError("日期格式需為 YYYY-MM-DD，例如 2026-11-12");
  return s;
}

/** Whole days from `a` to `b` (both "YYYY-MM-DD"). */
export const daysBetween = (a: string, b: string): number =>
  (Date.parse(b) - Date.parse(a)) / MS_PER_DAY;

/**
 * Events and study windows of every calendar week touching the local dates
 * `from`..`to` (inclusive); an event that spans a week boundary appears once.
 */
export function loadRange(
  db: Db,
  from: string,
  to: string,
  tz: string,
): { events: WeekEvent[]; windows: Interval[] } {
  const events = new Map<string, WeekEvent>();
  const windows: Interval[] = [];
  for (let monday = mondayOf(from); monday <= to; monday = addDays(monday, 7)) {
    const week = getWeek(db, monday, tz);
    for (const e of week.events) events.set(e.id, e);
    windows.push(...week.windows);
  }
  return { events: [...events.values()], windows };
}
