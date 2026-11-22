import { shiftSeriesDate, type Occurrence } from "../../../shared/calendar";
import type { EventInput, Scope } from "../../../shared/types";

export { shiftSeriesDate };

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
