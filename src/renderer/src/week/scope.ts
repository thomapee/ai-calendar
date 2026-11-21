import { addDays, daysBetween } from "../../../shared/calendar";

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
