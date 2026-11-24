import { AUTO_MODEL } from "../../shared/agent";
import { dataSchema } from "../../shared/schema";
import type { Data } from "../../shared/types";

type Raw = Record<string, unknown>;

/**
 * Version 1 to 2: Google's old default model (`gemini-4-hydrogen`) becomes `auto`. Any other
 * model was picked by hand and stays. Runs once, because the saved version moves on.
 */
function fromV1(raw: Raw): Raw {
  const settings = raw.settings as { ai?: Raw } | undefined;
  const ai = settings?.ai;
  const migrated =
    ai?.provider === "google" && ai.model === "gemini-4-hydrogen"
      ? { ...ai, model: AUTO_MODEL }
      : ai;
  return { ...raw, version: 2, settings: { ...settings, ai: migrated } };
}

/**
 * Version 2 to 3: 課程 and 作業 may carry a `tronclassId` (檢查 TronClass). Nothing is linked
 * yet; the version moves so an older app refuses the file instead of dropping the links.
 */
function fromV2(raw: Raw): Raw {
  return { ...raw, version: 3 };
}

const STEPS: Record<number, (raw: Raw) => Raw> = { 1: fromV1, 2: fromV2 };

/**
 * Turns whatever was read from disk into current Data, or null when it cannot: unparseable,
 * invalid, or written by a newer version of the app. Older versions get a step here when the
 * schema changes.
 */
export function migrate(raw: unknown): Data | null {
  let current = raw;
  for (;;) {
    const version =
      current && typeof current === "object"
        ? (current as { version?: unknown }).version
        : undefined;
    const step = typeof version === "number" ? STEPS[version] : undefined;
    if (!step) break;
    current = step(current as Raw);
  }
  const parsed = dataSchema.safeParse(current);
  return parsed.success ? parsed.data : null;
}
