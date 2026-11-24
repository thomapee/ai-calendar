import { shiftSeriesDate, type Occurrence } from "../../../shared/calendar";
import type { EventInput, Scope } from "../../../shared/types";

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
  if (scope.mode !== "all" || !occ.repeat) return patch;
  if (patch.repeat === null) return { date: occ.occurrenceDate, ...patch };
  if (patch.date === undefined) return patch;
  return {
    ...patch,
    date: shiftSeriesDate(occ.date, occ.occurrenceDate, patch.date),
  };
}

/** The fields of an edited 行程 that differ from what the editor opened with. */
export function changedFields(
  before: EventInput,
  after: EventInput,
): Partial<EventInput> {
  const patch: Partial<Record<keyof EventInput, unknown>> = {};
  for (const key of Object.keys(after) as (keyof EventInput)[])
    if (JSON.stringify(after[key]) !== JSON.stringify(before[key]))
      patch[key] = after[key];
  return patch as Partial<EventInput>;
}
