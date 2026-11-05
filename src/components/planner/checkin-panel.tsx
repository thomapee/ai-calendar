"use client";

import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import {
  closeCheckinAction,
  rescheduleAllOverdueAction,
  resolveOverdueAction,
} from "@/app/actions/checkin";
import { buttonClass, ErrorText, useAction } from "@/components/use-action";
import {
  formatDue,
  formatTimeRange,
  weekdayOf,
  WEEKDAY_CHARS,
} from "@/lib/time";
import type { Checkin } from "@/server/planner/checkin";

const headingText = (date: string) => {
  const [, m = "", d = ""] = date.split("-");
  return `明天 ${Number(m)}/${Number(d)}（${WEEKDAY_CHARS[weekdayOf(date) - 1]}）`;
};

/**
 * The daily check-in dialog. Mount it to open, unmount to close. It reports
 * the overdue blocks it showed when it opened, so only those are closed out.
 */
export function CheckinPanel({
  checkin,
  tz,
  onClose,
}: {
  checkin: Checkin;
  tz: string;
  onClose: () => void;
}) {
  const [shownIds] = useState(() => checkin.overdue.map((b) => b.blockId));
  const [resolved, setResolved] = useState<ReadonlySet<string>>(new Set());
  const rowAction = useAction();
  const closeAction = useAction();
  const dialogRef = useRef<HTMLDivElement>(null);

  const overdue = checkin.overdue.filter((b) => !resolved.has(b.blockId));

  const busy = closeAction.pending || rowAction.pending;

  function close() {
    if (busy) return;
    // The day the panel was rendered for, so closing after midnight does not
    // mark the new day as checked in.
    closeAction.run(
      () => closeCheckinAction({ blockIds: shownIds, today: checkin.today }),
      onClose,
    );
  }

  useEffect(() => {
    const opener = document.activeElement;
    dialogRef.current?.focus();
    return () => {
      if (opener instanceof HTMLElement) opener.focus();
    };
  }, []);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape" && !event.isComposing) close();
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  });

  // Keeps Tab and Shift+Tab inside the dialog, which makes aria-modal true.
  function trapTab(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (event.key !== "Tab") return;
    const dialog = event.currentTarget;
    const stops = [...dialog.querySelectorAll<HTMLElement>("button:enabled")];
    const first = stops[0];
    const last = stops[stops.length - 1];
    if (!first || !last) return;
    const active = document.activeElement;
    if (event.shiftKey && (active === first || active === dialog)) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && active === last) {
      event.preventDefault();
      first.focus();
    }
  }

  function resolve(blockId: string, action: "reschedule" | "drop" | "done") {
    rowAction.run(
      () => resolveOverdueAction(blockId, action),
      () => setResolved((prev) => new Set(prev).add(blockId)),
    );
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="checkin-heading"
        tabIndex={-1}
        onKeyDown={trapTab}
        className="flex max-h-full w-full max-w-md flex-col gap-4 overflow-y-auto rounded-lg bg-white p-5 shadow-xl dark:bg-zinc-900"
      >
        <h2 id="checkin-heading" className="text-lg font-semibold">
          {headingText(checkin.tomorrow)}
        </h2>

        <section className="flex flex-col gap-1">
          <h3 className="text-sm font-medium">明天的安排</h3>
          {checkin.tomorrowEvents.length === 0 ? (
            <p className="text-sm text-zinc-500">明天沒有安排。</p>
          ) : (
            <ul className="flex flex-col gap-1 text-sm">
              {checkin.tomorrowEvents.map((e) => (
                <li key={e.id} className="flex gap-2">
                  <span className="text-zinc-500 tabular-nums">
                    {e.allDay ? "全天" : formatTimeRange(e.start, e.end, tz)}
                  </span>
                  <span>{e.title}</span>
                </li>
              ))}
            </ul>
          )}
        </section>

        {checkin.dueSoon.length > 0 && (
          <section className="flex flex-col gap-1">
            <h3 className="text-sm font-medium">三天內截止</h3>
            <ul className="flex flex-col gap-1 text-sm">
              {checkin.dueSoon.map((item) => (
                <li key={item.id} className="flex gap-2">
                  <span>{item.title}</span>
                  <span className="text-zinc-500">
                    {item.due ? formatDue(Date.parse(item.due), tz) : ""}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        )}

        {overdue.length > 0 && (
          <section className="flex flex-col gap-2">
            <h3 className="text-sm font-medium">沒做完的時段</h3>
            <ul className="flex flex-col gap-2 text-sm">
              {overdue.map((b) => (
                <li key={b.blockId} className="flex flex-col gap-1">
                  <div className="flex gap-2">
                    <span>{b.title}</span>
                    <span className="text-zinc-500 tabular-nums">
                      {formatTimeRange(b.start, b.end, tz)}
                    </span>
                  </div>
                  <div className="flex gap-2">
                    {(
                      [
                        ["reschedule", "重排"],
                        ["drop", "不做了"],
                        ["done", "已完成"],
                      ] as const
                    ).map(([action, label]) => (
                      <button
                        key={action}
                        type="button"
                        className={buttonClass}
                        disabled={rowAction.pending}
                        onClick={() => resolve(b.blockId, action)}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </li>
              ))}
            </ul>
            <button
              type="button"
              className={`${buttonClass} self-start`}
              disabled={rowAction.pending}
              onClick={() =>
                rowAction.run(rescheduleAllOverdueAction, () =>
                  setResolved(new Set(checkin.overdue.map((b) => b.blockId))),
                )
              }
            >
              全部放回待安排
            </button>
          </section>
        )}

        <ErrorText error={rowAction.error ?? closeAction.error} />
        <button
          type="button"
          className={`${buttonClass} self-end`}
          disabled={busy}
          onClick={close}
        >
          知道了
        </button>
      </div>
    </div>
  );
}
