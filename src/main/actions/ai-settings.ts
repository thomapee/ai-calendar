import { aiSettingsPatchSchema } from "../../shared/schema";
import type { AiSettings } from "../../shared/types";
import type { Settings } from "../store";
import { parse } from "./errors";

/**
 * Model, 思考程度, system prompt and Antigravity's own choices; `systemPrompt: null` means the
 * default. Antigravity's choices are added to those saved, one category at a time, so picks
 * made in quick succession all stay.
 */
export async function updateAiSettings(
  store: Settings,
  patch: Partial<AiSettings>,
): Promise<void> {
  const value = parse(aiSettingsPatchSchema, patch);
  await store.set((d) => {
    const agy = { ...d.settings.ai.agy, ...value.agy };
    d.settings.ai = { ...d.settings.ai, ...value, agy };
  });
}
