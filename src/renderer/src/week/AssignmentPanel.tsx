import { useState } from "react";
import type { Assignment, Data, Step } from "../../../shared/types";
import { unfinishedAssignments } from "./due";

const STORAGE_KEY = "ai-calendar:assignment-panel";

type Props = {
  data: Readonly<Data>;
  onOpen: (assignmentId: string) => void;
  onDragStep: (
    step: Step,
    assignment: Assignment,
    at: { x: number; y: number },
  ) => void;
};

function readOpen(): boolean {
  try {
    return localStorage.getItem(STORAGE_KEY) !== "closed";
  } catch {
    return true;
  }
}

function writeOpen(open: boolean): void {
  try {
    localStorage.setItem(STORAGE_KEY, open ? "open" : "closed");
  } catch {
    // Storage may be unavailable; the panel just forgets its state.
  }
}

function dueLabel(due: string | null): string {
  if (!due) return "沒有截止";
  const [date, time] = due.split("T") as [string, string];
  const [, m, d] = date.split("-").map(Number);
  return `${m}/${d} ${time}`;
}

/** The 作業 still to do, beside the week; their 步驟 are dragged onto the grid. */
export function AssignmentPanel({ data, onOpen, onDragStep }: Props) {
  const [open, setOpen] = useState(readOpen);
  const toggle = () => {
    setOpen(!open);
    writeOpen(!open);
  };

  if (!open)
    return (
      <aside className="flex w-10 shrink-0 flex-col items-center border-l border-line pt-3">
        <button
          type="button"
          aria-label="打開作業欄"
          title="作業"
          onClick={toggle}
          className="rounded-md px-1.5 py-2 text-[13px] text-ink-soft [writing-mode:vertical-rl] hover:bg-ink/6 hover:text-ink"
        >
          作業
        </button>
      </aside>
    );

  const assignments = unfinishedAssignments(data);
  const colorOf = (a: Assignment) =>
    data.courses.find((c) => c.id === a.courseId)?.color ?? "#8d999b";

  return (
    <aside className="flex w-64 shrink-0 flex-col border-l border-line">
      <div className="flex h-11 shrink-0 items-center border-b border-line pr-1.5 pl-4">
        <h2 className="text-[14px] font-semibold">作業</h2>
        <button
          type="button"
          aria-label="收起作業欄"
          title="收起"
          onClick={toggle}
          className="ml-auto rounded-md px-2 py-1 text-ink-faint hover:bg-ink/6 hover:text-ink"
        >
          »
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-2 py-2">
        {assignments.length === 0 && (
          <p className="px-2 py-4 text-[13px] text-ink-faint">
            沒有未完成的作業。到「課程」新增作業和步驟，就能拖到週曆上安排時間。
          </p>
        )}
        {assignments.map((a) => (
          <div key={a.id} className="mb-2">
            <button
              type="button"
              aria-label={`開啟作業 ${a.title}`}
              onClick={() => onOpen(a.id)}
              className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left hover:bg-ink/4"
            >
              <span
                className="size-2 shrink-0 rounded-full"
                style={{ background: colorOf(a) }}
              />
              <span className="min-w-0 flex-1 truncate text-[13px] font-medium">
                {a.title}
              </span>
              <span className="shrink-0 font-num text-[11px] text-ink-soft tabular-nums">
                {dueLabel(a.due)}
              </span>
            </button>
            <ul className="mt-0.5 flex flex-col gap-1 pl-4">
              {a.steps
                .filter((s) => !s.done)
                .map((s) => (
                  <li
                    key={s.id}
                    title="拖到週曆上安排時間"
                    onPointerDown={(e) => {
                      if (e.button !== 0) return;
                      e.preventDefault();
                      onDragStep(s, a, { x: e.clientX, y: e.clientY });
                    }}
                    className="flex cursor-grab touch-none items-center gap-2 rounded-md border border-line bg-surface px-2 py-1 text-[13px] select-none hover:border-line-strong active:cursor-grabbing"
                    style={{ borderLeft: `3px solid ${colorOf(a)}` }}
                  >
                    <span className="min-w-0 flex-1 truncate">{s.title}</span>
                    <span className="shrink-0 font-num text-[11px] text-ink-faint tabular-nums">
                      {s.minutes ?? 60} 分
                    </span>
                  </li>
                ))}
            </ul>
          </div>
        ))}
      </div>
    </aside>
  );
}
