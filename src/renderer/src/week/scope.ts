import {
  addDays,
  daysBetween,
  type Occurrence,
} from "../../../shared/calendar";
import type { EventInput, Scope } from "../../../shared/types";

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

/**
 * The patch to send for an edit of one occurrence. For 全部 on a repeat, the date is turned into
 * the series' new first date, unless the repeat is being turned off: then the 行程 becomes a
 * one-off on the date the student is looking at.
 */
export function patchForScope(
  occ: Pick<Occurrence, "date" | "occurrenceDate" | "repeat">,
  patch: Partial<EventInput>,
  scope: Scope,
): Partial<EventInput> {
  if (scope.mode !== "all" || !occ.repeat || patch.date === undefined)
    return patch;
  if (patch.repeat === null) return patch;
  return {
    ...patch,
    date: shiftSeriesDate(occ.date, occ.occurrenceDate, patch.date),
  };
}
