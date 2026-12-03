import type { CalendarEvent } from "../types";
import { addDays, daysBetween } from "./dates";

export type Occurrence = CalendarEvent & { occurrenceDate: string };

/** Every occurrence of `events` in the seven days starting at `start`. */
export function occurrencesInWeek(
  events: CalendarEvent[],
  start: string,
): Occurrence[] {
  const end = addDays(start, 6);
  const out: Occurrence[] = [];
  for (const e of events) {
    if (!e.repeat) {
      if (e.date >= start && e.date <= end)
        out.push({ ...e, occurrenceDate: e.date });
      continue;
    }
    // The series' weekday falls once in any seven-day window.
    const offset = ((daysBetween(start, e.date) % 7) + 7) % 7;
    const date = addDays(start, offset);
    if (occursOn(e, date)) out.push({ ...e, occurrenceDate: date });
  }
  return out;
}

/** Whether `e` takes place on `date`: its own date, or a week of its series not left out. */
export function occursOn(e: CalendarEvent, date: string): boolean {
  if (!e.repeat) return date === e.date;
  return (
    date >= e.date &&
    daysBetween(e.date, date) % 7 === 0 &&
    (e.repeat.until === null || date <= e.repeat.until) &&
    !e.repeat.skip.includes(date)
  );
}

/**
 * 只改這次: leaves `date` out of the series and returns a one-off copy on that date with the
 * patch applied. Neither input is mutated.
 */
export function splitOccurrence(
  series: CalendarEvent,
  date: string,
  patch: Partial<CalendarEvent>,
  newId: string,
): { series: CalendarEvent; single: CalendarEvent } {
  const repeat = series.repeat ?? { until: null, skip: [] };
  return {
    series: { ...series, repeat: { ...repeat, skip: [...repeat.skip, date] } },
    single: { ...series, date, ...patch, id: newId, repeat: null },
  };
}
