"use client";

import {
  createCommitmentAction,
  deleteCommitmentAction,
} from "@/app/actions/setup";
import {
  buttonClass,
  ErrorText,
  field,
  inputClass,
  useAction,
} from "@/components/use-action";
import { WEEKDAY_CHARS } from "@/lib/time";
import type { Commitment } from "@/server/planner/courses";

const KIND_LABELS: Record<Commitment["kind"], string> = {
  job: "打工",
  club: "社團",
  other: "其他",
};

function CommitmentRow({ commitment }: { commitment: Commitment }) {
  const { error, run, pending } = useAction();
  return (
    <li className="flex flex-wrap items-center gap-2 text-sm">
      <span>
        {commitment.title}（{KIND_LABELS[commitment.kind]}）　週
        {WEEKDAY_CHARS[commitment.weekday - 1]} {commitment.startTime}–
        {commitment.endTime}
      </span>
      <button
        type="button"
        className={buttonClass}
        disabled={pending}
        onClick={() => run(() => deleteCommitmentAction(commitment.id))}
      >
        刪除
      </button>
      <ErrorText error={error} />
    </li>
  );
}

export function CommitmentForm({ commitments }: { commitments: Commitment[] }) {
  const { error, pending, submit } = useAction();
  return (
    <div className="flex flex-col gap-3">
      <form
        method="post"
        className="flex flex-wrap items-end gap-2"
        onSubmit={(e) =>
          submit(e, (data) =>
            createCommitmentAction({
              title: field(data, "title"),
              kind: field(data, "kind"),
              weekday: Number(field(data, "weekday")),
              startTime: field(data, "startTime"),
              endTime: field(data, "endTime"),
            }),
          )
        }
      >
        <label className="text-sm">
          名稱
          <input name="title" maxLength={40} className={`${inputClass} ml-1`} />
        </label>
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
          星期
          <select name="weekday" className={`${inputClass} ml-1`}>
            {WEEKDAY_CHARS.map((label, i) => (
              <option key={label} value={i + 1}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label className="text-sm">
          開始
          <input
            name="startTime"
            type="time"
            defaultValue="18:00"
            className={`${inputClass} ml-1`}
          />
        </label>
        <label className="text-sm">
          結束
          <input
            name="endTime"
            type="time"
            defaultValue="21:00"
            className={`${inputClass} ml-1`}
          />
        </label>
        <button type="submit" className={buttonClass} disabled={pending}>
          新增行程
        </button>
        <ErrorText error={error} />
      </form>
      <ul className="flex flex-col gap-1">
        {commitments.map((c) => (
          <CommitmentRow key={c.id} commitment={c} />
        ))}
      </ul>
    </div>
  );
}
