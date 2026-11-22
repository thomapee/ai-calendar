import { aiSettingsPatchSchema } from "../../shared/schema";
import type { AiSettings } from "../../shared/types";
import type { Changes } from "../store";
import { parse } from "./errors";

/** Model, 思考程度 and system prompt; `systemPrompt: null` means the default. */
export async function updateAiSettings(
  store: Changes,
  patch: Partial<AiSettings>,
): Promise<void> {
  const value = parse(aiSettingsPatchSchema, patch);
  await store.change("修改 AI 設定", (d) => {
    d.settings.ai = { ...d.settings.ai, ...value };
  });
}
