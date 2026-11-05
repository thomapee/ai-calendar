"use client";

import { updateSettingsAction } from "@/app/actions/setup";
import {
  buttonClass,
  ErrorText,
  field,
  inputClass,
  useAction,
} from "@/components/use-action";
import { WEEKDAY_CHARS } from "@/lib/time";
import type { Settings } from "@/server/planner/settings";

const DAYS = ["1", "2", "3", "4", "5", "6", "7"] as const;

function save(data: FormData) {
  const studyWindows = Object.fromEntries(
    DAYS.map((d) => [
      d,
      data.get(`off-${d}`)
        ? null
        : { start: field(data, `start-${d}`), end: field(data, `end-${d}`) },
    ]),
  );
  return updateSettingsAction({
    semesterStart: field(data, "semesterStart"),
    semesterEnd: field(data, "semesterEnd"),
    studyWindows,
  });
}

export function SettingsForm({ settings }: { settings: Settings }) {
  const { error, pending, submit } = useAction();
  return (
    // Saved values stay in the fields, so the form is not reset on success.
    <form
      method="post"
      className="flex flex-col gap-6"
      onSubmit={(e) => submit(e, save, false)}
    >
      <section className="flex flex-col gap-2">
        <h2 className="text-lg font-semibold">學期</h2>
        <div className="flex flex-wrap gap-4">
          <label className="text-sm">
            開始日
            <input
              name="semesterStart"
              type="date"
              defaultValue={settings.semesterStart ?? ""}
              className={`${inputClass} ml-1`}
            />
          </label>
          <label className="text-sm">
            結束日
            <input
              name="semesterEnd"
              type="date"
              defaultValue={settings.semesterEnd ?? ""}
              className={`${inputClass} ml-1`}
            />
          </label>
        </div>
      </section>
      <section className="flex flex-col gap-2">
        <h2 className="text-lg font-semibold">可讀書時段</h2>
        {DAYS.map((d, i) => {
          const w = settings.studyWindows[d];
          const label = `週${WEEKDAY_CHARS[i]}`;
          return (
            <div key={d} className="flex flex-wrap items-center gap-3 text-sm">
              <span className="w-8">{label}</span>
              <input
                name={`start-${d}`}
                type="time"
                aria-label={`${label}開始`}
                defaultValue={w?.start ?? "08:00"}
                className={inputClass}
              />
              <span>–</span>
              <input
                name={`end-${d}`}
                type="time"
                aria-label={`${label}結束`}
                defaultValue={w?.end ?? "23:00"}
                className={inputClass}
              />
              <label className="flex items-center gap-1">
                <input
                  name={`off-${d}`}
                  type="checkbox"
                  defaultChecked={w === null}
                />
                不排
              </label>
            </div>
          );
        })}
      </section>
      <div className="flex items-center gap-3">
        <button type="submit" disabled={pending} className={buttonClass}>
          儲存設定
        </button>
        <ErrorText error={error} />
      </div>
    </form>
  );
}
