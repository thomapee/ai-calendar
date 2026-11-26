import { DEFAULT_MODEL } from "../../shared/agent";
import { dataSchema } from "../../shared/schema";
import type { Data } from "../../shared/types";

type Raw = Record<string, unknown>;

/** Version 1 to 2: only the version moves (自動 model mode, which it set up, is gone in 5). */
function fromV1(raw: Raw): Raw {
  return { ...raw, version: 2 };
}

/**
 * Version 2 to 3: 課程 and 作業 may carry a `tronclassId` (檢查 TronClass). Nothing is linked
 * yet; the version moves so an older app refuses the file instead of dropping the links.
 */
function fromV2(raw: Raw): Raw {
  return { ...raw, version: 3 };
}

/**
 * Version 3 to 4: what 檢查 TronClass brought in moves into the data (`tronclassSync`), so 復原
 * undoes it too. It starts empty; the next check carries over what `tronclass-sync.json` held.
 */
function fromV3(raw: Raw): Raw {
  return {
    ...raw,
    version: 4,
    tronclassSync: { homeworks: {}, scheduled: [] },
  };
}

const list = (v: unknown): Raw[] => (Array.isArray(v) ? (v as Raw[]) : []);

function without(raw: Raw, key: string): Raw {
  const copy = { ...raw };
  delete copy[key];
  return copy;
}

/**
 * Version 4 to 5: the AI is always on Google, so the provider leaves the settings; a Google
 * model picked by hand stays, anything else (another provider's, or 自動) becomes the default.
 * 作業 steps are gone, from 作業 and from the 行程 they were scheduled into.
 */
function fromV4(raw: Raw): Raw {
  const settings = (raw.settings ?? {}) as Raw;
  const { provider, ...rest } = (settings.ai ?? {}) as Raw;
  const ai = {
    ...rest,
    model:
      provider === "google" && rest.model !== "auto"
        ? rest.model
        : DEFAULT_MODEL,
  };
  return {
    ...raw,
    version: 5,
    events: list(raw.events).map((e) => without(e, "stepId")),
    assignments: list(raw.assignments).map((a) => without(a, "steps")),
    settings: { ...settings, ai },
  };
}

/** The data version this app writes. */
const CURRENT = 5;

const STEPS: Record<number, (raw: Raw) => Raw> = {
  1: fromV1,
  2: fromV2,
  3: fromV3,
  4: fromV4,
};

/** Whether data read from disk was written by a newer app than this one. */
export function isNewer(raw: unknown): boolean {
  const version =
    raw && typeof raw === "object"
      ? (raw as { version?: unknown }).version
      : undefined;
  return typeof version === "number" && version > CURRENT;
}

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
