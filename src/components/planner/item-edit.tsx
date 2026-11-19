"use client";

import { useState, type FormEvent } from "react";
import { updateItemAction } from "@/app/actions/items";
import {
  buttonClass,
  ErrorText,
  field,
  inputClass,
  optionalText,
  useAction,
} from "@/components/use-action";
import { DUE_INVALID } from "@/lib/messages";
import { localToUtcMs, utcMsToLocal } from "@/lib/time";
import type { InboxItem } from "@/server/planner/items";
import { DEFAULT_DUE_TIME, KIND_LABELS } from "./item-fields";

export function ItemEdit({
  item,
  courses,
  tz,
  onClose,
}: {
  item: InboxItem;
  courses: Array<{ id: string; name: string }>;
  tz: string;
  onClose: () => void;
}) {
  const { error, pending, run } = useAction();
  const initial =
    item.due === null ? null : utcMsToLocal(Date.parse(item.due), tz);
  const [dueDate, setDueDate] = useState(initial?.date ?? "");
  const [dueTime, setDueTime] = useState(initial?.time ?? DEFAULT_DUE_TIME);
  const [warning, setWarning] = useState<string | null>(null);

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const estimate = field(data, "estimateMinutes");
    const values = {
      kind: field(data, "kind"),
      title: field(data, "title"),
      courseId: optionalText(data, "courseId") ?? null,
      estimateMinutes: estimate ? Number(estimate) : null,
      notes: optionalText(data, "notes") ?? null,
    };
    // Only fields the student changed are sent, so an untouched imported due
    // (which may carry seconds the inputs cannot show) is never pinned.
    const patch: Record<string, string | number | null> = Object.fromEntries(
      Object.entries(values).filter(
        ([key, value]) => value !== item[key as keyof typeof values],
      ),
    );
    if (
      dueDate !== (initial?.date ?? "") ||
      dueTime !== (initial?.time ?? DEFAULT_DUE_TIME)
    ) {
      let due: string | null = null;
      if (dueDate) {
        const ms = localToUtcMs(dueDate, dueTime || DEFAULT_DUE_TIME, tz);
        if (Number.isNaN(ms)) {
          // Surface through the same error channel as a server refusal.
          run(() =>
            Promise.resolve({ ok: false as const, error: DUE_INVALID }),
          );
          return;
        }
        due = new Date(ms).toISOString();
      }
      patch.due = due;
    }
    if (Object.keys(patch).length === 0) {
      onClose();
      return;
    }
    let warned = false;
    run(
      async () => {
        const result = await updateItemAction(item.id, patch);
        const text = result.ok ? (result.data.warning ?? null) : null;
        warned = text !== null;
        setWarning(text);
        return result;
      },
      // A warning keeps the form open so the student can read it.
      () => {
        if (!warned) onClose();
      },
    );
  }

  return (
    <form
      method="post"
      className="flex flex-wrap items-end gap-2"
      onSubmit={onSubmit}
    >
      <label className="text-sm">
        類型
        <select
          name="kind"
          defaultValue={item.kind}
          className={`${inputClass} ml-1`}
        >
          {Object.entries(KIND_LABELS).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <label className="text-sm">
        標題
        <input
          name="title"
          maxLength={120}
          defaultValue={item.title}
          className={`${inputClass} ml-1`}
        />
      </label>
      <label className="text-sm">
        課程
        <select
          name="courseId"
          defaultValue={item.courseId ?? ""}
          className={`${inputClass} ml-1`}
        >
          <option value="">（不指定）</option>
          {courses.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      </label>
      <div role="group" aria-label="截止" className="text-sm">
        <span aria-hidden="true">截止</span>
        <input
          aria-label="日期"
          name="dueDate"
          type="date"
          value={dueDate}
          onChange={(e) => setDueDate(e.target.value)}
          className={`${inputClass} ml-1`}
        />
        <input
          aria-label="時間"
          name="dueTime"
          type="time"
          value={dueTime}
          onChange={(e) => setDueTime(e.target.value)}
          className={`${inputClass} ml-1`}
        />
      </div>
      <button
        type="button"
        className={buttonClass}
        onClick={() => {
          setDueDate("");
          setDueTime(DEFAULT_DUE_TIME);
        }}
      >
        清除
      </button>
      <label className="text-sm">
        預估分鐘
        <input
          name="estimateMinutes"
          type="number"
          min={5}
          max={6000}
          defaultValue={item.estimateMinutes ?? ""}
          className={`${inputClass} ml-1 w-20`}
        />
      </label>
      <label className="text-sm">
        備註
        <textarea
          name="notes"
          maxLength={2000}
          defaultValue={item.notes ?? ""}
          className={`${inputClass} ml-1`}
        />
      </label>
      <button type="submit" className={buttonClass} disabled={pending}>
        儲存
      </button>
      <button type="button" className={buttonClass} onClick={onClose}>
        取消
      </button>
      <ErrorText error={error} />
      {warning && (
        <p role="status" className="text-sm text-amber-700 dark:text-amber-400">
          {warning}
        </p>
      )}
    </form>
  );
}
