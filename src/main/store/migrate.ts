import { AUTO_MODEL } from "../../shared/agent";
import { dataSchema } from "../../shared/schema";
import type { Data } from "../../shared/types";

/**
 * Version 1 to 2: Google's old default model (`gemini-4-hydrogen`) becomes `auto`. Any other
 * model was picked by hand and stays. Runs once, because the saved version moves to 2.
 */
function fromV1(raw: Record<string, unknown>): unknown {
  const settings = raw.settings as { ai?: Record<string, unknown> } | undefined;
  const ai = settings?.ai;
  const migrated =
    ai?.provider === "google" && ai.model === "gemini-4-hydrogen"
      ? { ...ai, model: AUTO_MODEL }
      : ai;
  return { ...raw, version: 2, settings: { ...settings, ai: migrated } };
}

/**
 * Turns whatever was read from disk into current Data, or null when it cannot: unparseable,
 * invalid, or written by a newer version of the app. Older versions get a step here when the
 * schema changes.
 */
export function migrate(raw: unknown): Data | null {
  const old =
    raw &&
    typeof raw === "object" &&
    (raw as { version?: unknown }).version === 1
      ? fromV1(raw as Record<string, unknown>)
      : raw;
  const parsed = dataSchema.safeParse(old);
  return parsed.success ? parsed.data : null;
}
