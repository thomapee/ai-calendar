import { useState } from "react";
import type { Assignment, Course } from "../../../shared/types";
import { useDismiss } from "../ui";

type Props = {
  dues: { assignment: Assignment; time: string }[];
  courses: Course[];
  onOpenAssignment?: (assignmentId: string) => void;
  /** Near the right edge of the week, which cuts off what passes it: the list opens leftward. */
  leftward?: boolean;
};

/** A day's 截止 under its date: how many, and a click lists them. */
export function DueBadge({
  dues,
  courses,
  onOpenAssignment,
  leftward = false,
}: Props) {
  const [open, setOpen] = useState(false);
  const ref = useDismiss<HTMLDivElement>(open, () => setOpen(false));
  if (dues.length === 0) return null;
  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="rounded bg-danger px-1.5 py-px text-[11px] leading-tight font-medium text-white hover:bg-danger/85"
      >
        {dues.length} 項截止
      </button>
      {open && (
        <ul
          className={`absolute top-full z-20 mt-1 w-64 rounded-lg border border-line bg-surface py-1 shadow-[0_4px_16px_rgb(31_43_46/0.16)] ${leftward ? "right-0" : "left-0"}`}
        >
          {dues.map(({ assignment: a, time }) => (
            <li key={a.id}>
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  onOpenAssignment?.(a.id);
                }}
                className="flex w-full flex-col px-3 py-1.5 text-left hover:bg-ink/4"
              >
                <span className="flex w-full gap-2 text-[13px]">
                  <span className="min-w-0 flex-1 truncate font-medium">
                    {a.title}
                  </span>
                  <span className="font-num text-danger tabular-nums">
                    {time}
                  </span>
                </span>
                <span className="truncate text-[12px] text-ink-soft">
                  {courses.find((c) => c.id === a.courseId)?.name}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
