import { dataSchema } from "../../shared/schema";
import type { Data } from "../../shared/types";

/**
 * Turns whatever was read from disk into current Data, or null when it cannot: unparseable,
 * invalid, or written by a newer version of the app. Older versions get a step here when the
 * schema changes.
 */
export function migrate(raw: unknown): Data | null {
  const parsed = dataSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}
