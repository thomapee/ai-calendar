"use client";

import { useState } from "react";
import {
  addStepAction,
  setItemStatusAction,
  setStepStatusAction,
} from "@/app/actions/items";
import {
  buttonClass,
  ErrorText,
  field,
  inputClass,
  useAction,
} from "@/components/use-action";
import { formatDue, todayIn, utcMsToLocal } from "@/lib/time";
import type { InboxItem } from "@/server/planner/items";

export type DragPayload = {
  itemId: string;
  stepId?: string;
  minutes: number;
  deadline: number | null;
  title: string;
};

const DEFAULT_MINUTES = 60;
/** A whole item is dragged as one block of at most this long. */
const MAX_ITEM_DRAG_MINUTES = 120;
const MS_PER_DAY = 86_400_000;

const dayNumber = (date: string) => Date.parse(`${date}T00:00:00Z`);

/** Whole local calendar days from `now` to `due`, as display text. */
function dueText(due: number, now: number, tz: string): string {
  const label = formatDue(due, tz);
  if (due < now) return `${label}　已過期`;
  const days = Math.round(
    (dayNumber(utcMsToLocal(due, tz).date) - dayNumber(todayIn(tz, now))) /
      MS_PER_DAY,
  );
  return `${label}　${days === 0 ? "今天截止" : `還有 ${days} 天`}`;
}

function StepForm({ itemId }: { itemId: string }) {
  const { error, pending, submit } = useAction();
  return (
    <form
      className="flex flex-wrap items-end gap-2"
      onSubmit={(e) =>
        submit(e, (data) =>
          addStepAction({
            itemId,
            title: field(data, "title"),
            minutes: Number(field(data, "minutes")),
          }),
        )
      }
    >
      <input
        name="title"
        aria-label="步驟名稱"
        maxLength={80}
        className={`${inputClass} w-32`}
      />
      <input
        name="minutes"
        type="number"
        aria-label="步驟分鐘"
        min={5}
        max={600}
        defaultValue={30}
        className={`${inputClass} w-16`}
      />
      <button type="submit" className={buttonClass} disabled={pending}>
        新增步驟
      </button>
      <ErrorText error={error} />
    </form>
  );
}

function InboxRow({
  item,
  now,
  tz,
  onDragStart,
}: {
  item: InboxItem;
  now: number;
  tz: string;
  onDragStart?: (p: DragPayload) => void;
}) {
  const { error, pending, run } = useAction();
  const deadline = item.due === null ? null : Date.parse(item.due);
  // Only a small handle is draggable: inputs inside a draggable ancestor misbehave.
  const handle = (payload: DragPayload) =>
    onDragStart ? (
      <span
        draggable
        aria-label={`拖曳 ${payload.title}`}
        title="拖曳到週曆"
        className="cursor-grab px-1 select-none"
        onDragStart={(e) => {
          e.dataTransfer.setData("text/plain", payload.title);
          e.dataTransfer.effectAllowed = "move";
          onDragStart(payload);
        }}
      >
        ⠿
      </span>
    ) : null;
  return (
    <li className="flex flex-col gap-2 rounded border border-zinc-300 p-3 dark:border-zinc-700">
      <div className="flex flex-wrap items-center gap-2">
        {handle({
          itemId: item.id,
          minutes: Math.min(
            item.estimateMinutes ?? DEFAULT_MINUTES,
            MAX_ITEM_DRAG_MINUTES,
          ),
          deadline,
          title: item.title,
        })}
        {item.courseColor && (
          <span
            aria-label={item.courseName ?? undefined}
            className="inline-block size-3 rounded-full"
            style={{ backgroundColor: item.courseColor }}
          />
        )}
        <strong>{item.title}</strong>
        {deadline !== null && (
          <span className="text-sm">{dueText(deadline, now, tz)}</span>
        )}
        <button
          type="button"
          className={buttonClass}
          disabled={pending}
          onClick={() => run(() => setItemStatusAction(item.id, "done"))}
        >
          完成
        </button>
        <button
          type="button"
          className={buttonClass}
          disabled={pending}
          onClick={() => run(() => setItemStatusAction(item.id, "dropped"))}
        >
          不做了
        </button>
      </div>
      <ErrorText error={error} />
      <ul className="flex flex-col gap-1">
        {item.steps
          .filter((s) => s.status === "todo")
          .map((s) => (
            <li
              key={s.id}
              className={`flex flex-wrap items-center gap-2 text-sm ${s.scheduled ? "opacity-50" : ""}`}
            >
              {handle({
                itemId: item.id,
                stepId: s.id,
                minutes: s.minutes,
                deadline,
                title: s.title,
              })}
              <span>{s.title}</span>
              <span>{s.minutes} 分鐘</span>
              {s.scheduled && <span>已排</span>}
              <button
                type="button"
                className={buttonClass}
                disabled={pending}
                onClick={() => run(() => setStepStatusAction(s.id, "done"))}
              >
                完成
              </button>
            </li>
          ))}
      </ul>
      <StepForm itemId={item.id} />
    </li>
  );
}

export function Inbox({
  items,
  tz,
  now,
  onDragStart,
}: {
  items: InboxItem[];
  tz: string;
  now?: number;
  onDragStart?: (p: DragPayload) => void;
}) {
  const [mountedAt] = useState(() => Date.now());
  return (
    <section className="flex flex-col gap-3" aria-labelledby="inbox-heading">
      <h2 id="inbox-heading" className="text-lg font-semibold">
        待安排
      </h2>
      {items.length === 0 ? (
        <p className="text-sm">待安排是空的。新增一項作業或考試開始吧。</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {items.map((item) => (
            <InboxRow
              key={item.id}
              item={item}
              now={now ?? mountedAt}
              tz={tz}
              onDragStart={onDragStart}
            />
          ))}
        </ul>
      )}
    </section>
  );
}
