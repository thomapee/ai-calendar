"use client";

import { createItemAction } from "@/app/actions/items";
import {
  buttonClass,
  ErrorText,
  field,
  inputClass,
  optionalText,
  useAction,
} from "@/components/use-action";
import { localToUtcMs } from "@/lib/time";

const KIND_LABELS = { assignment: "作業", exam: "考試", other: "其他" };
const DEFAULT_DUE_TIME = "23:59";

const DUE_INVALID = "截止時間格式不正確";

/**
 * Local due date + time in `tz` to an ISO instant. No date means no deadline
 * (`undefined`); a date that cannot be converted is `null`.
 */
function dueInstant(data: FormData, tz: string): string | undefined | null {
  const date = field(data, "dueDate");
  if (!date) return undefined;
  const time = field(data, "dueTime") || DEFAULT_DUE_TIME;
  const ms = localToUtcMs(date, time, tz);
  return Number.isNaN(ms) ? null : new Date(ms).toISOString();
}

export function ItemForm({
  courses,
  tz,
}: {
  courses: Array<{ id: string; name: string }>;
  tz: string;
}) {
  const { error, pending, submit } = useAction();
  return (
    <form
      className="flex flex-wrap items-end gap-2"
      onSubmit={(e) =>
        submit(e, (data) => {
          const due = dueInstant(data, tz);
          if (due === null) {
            return Promise.resolve({ ok: false as const, error: DUE_INVALID });
          }
          const estimate = field(data, "estimateMinutes");
          return createItemAction({
            kind: field(data, "kind"),
            title: field(data, "title"),
            courseId: optionalText(data, "courseId"),
            due,
            estimateMinutes: estimate ? Number(estimate) : undefined,
          });
        })
      }
    >
      <label className="text-sm">
        類型
        <select name="kind" className={`${inputClass} ml-1`}>
          {Object.entries(KIND_LABELS).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <label className="text-sm">
        標題
        <input name="title" maxLength={120} className={`${inputClass} ml-1`} />
      </label>
      <label className="text-sm">
        課程
        <select name="courseId" className={`${inputClass} ml-1`}>
          <option value="">（不指定）</option>
          {courses.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      </label>
      <label className="text-sm">
        截止日期
        <input name="dueDate" type="date" className={`${inputClass} ml-1`} />
      </label>
      <label className="text-sm">
        截止時間
        <input
          name="dueTime"
          type="time"
          defaultValue={DEFAULT_DUE_TIME}
          className={`${inputClass} ml-1`}
        />
      </label>
      <label className="text-sm">
        預估分鐘
        <input
          name="estimateMinutes"
          type="number"
          min={5}
          max={6000}
          className={`${inputClass} ml-1 w-20`}
        />
      </label>
      <button type="submit" className={buttonClass} disabled={pending}>
        新增
      </button>
      <ErrorText error={error} />
    </form>
  );
}
