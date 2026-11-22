import { settingsPatchSchema } from "../../shared/schema";
import type { WeekSettingsPatch } from "../../shared/types";
import type { Changes } from "../store";
import { ActionError, parse } from "./errors";

export async function updateSettings(
  store: Changes,
  patch: WeekSettingsPatch,
): Promise<void> {
  const value = parse(settingsPatchSchema, patch);
  const next = { ...store.data.settings, ...value };
  if (next.dayEnd <= next.dayStart)
    throw new ActionError("顯示的結束時間要晚於開始時間");
  await store.change("修改週曆設定", (d) => {
    d.settings = next;
  });
}
