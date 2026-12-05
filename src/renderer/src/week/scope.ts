import type { EventInput } from "../../../shared/types";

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
