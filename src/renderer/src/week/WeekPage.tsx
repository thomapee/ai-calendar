import { useEffect, useRef, useState, type ReactNode } from "react";
import type { AppState, Result } from "../../../shared/api";
import {
  DEFAULT_STEP_MINUTES,
  fromMinutes,
  LAST_MINUTE,
  toMinutes,
  weekStart as startOfWeek,
  type Occurrence,
} from "../../../shared/calendar";
import type {
  Assignment,
  EventInput,
  Scope,
  Step,
} from "../../../shared/types";
import { Button, report as reportTo, Toast, type ToastMessage } from "../ui";
import { AssignmentPanel } from "./AssignmentPanel";
import { useClock } from "./clock";
import { occurrenceColor } from "./colors";
import { EventEditor } from "./EventEditor";
import { changedFields, patchForScope } from "./scope";
import { WeekHeader } from "./WeekHeader";
import { WeekView, type GridHandle } from "./WeekView";

type Editing =
  | { kind: "new"; initial: EventInput }
  | { kind: "edit"; occ: Occurrence; initial: EventInput };

/** A 步驟 being dragged from the 作業 panel, and the slot under the pointer. */
type StepDrag = {
  step: Step;
  assignment: Assignment;
  x: number;
  y: number;
  target: { date: string; start: string } | null;
};

/** A drag of a repeating 行程, waiting for 只改這次 or 全部. */
type PendingMove = { occ: Occurrence; patch: Partial<EventInput> };

type Props = {
  state: AppState;
  notice: string | null;
  onDismissNotice: () => void;
  /** The app header, with this page's controls inside. */
  header: (controls?: ReactNode) => ReactNode;
  /** A message to show; a new `id` shows it again with a fresh timer. */
  toast: ToastMessage | null;
  /** Tells two toasts with the same text apart. */
  onMessage: (message: string | null) => void;
  onOpenAssignment: (assignmentId: string) => void;
  /** Whether the 作業 panel is shown (it makes room when the AI panel is open). */
  showAssignments: boolean;
  /** Opens the AI on a time range, sending the title at once when typed. */
  onAskAi: (
    range: { date: string; start: string; end: string },
    text: string,
  ) => void;
};

function toInput(occ: Occurrence): EventInput {
  return {
    title: occ.title,
    categoryId: occ.categoryId,
    notes: occ.notes,
    date: occ.occurrenceDate,
    start: occ.start,
    end: occ.end,
    repeat: occ.repeat ? { until: occ.repeat.until } : null,
  };
}

export function WeekPage({
  state,
  notice,
  onDismissNotice,
  header,
  toast,
  onMessage: setMessage,
  onOpenAssignment,
  showAssignments,
  onAskAi,
}: Props) {
  const { data } = state;
  const { today, minutes: now } = useClock();
  // Any date in the week on screen; the week itself follows the 每週第一天 setting.
  const [anchor, setAnchor] = useState(today);
  const weekStart = startOfWeek(anchor, data.settings.weekStartsOn);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [pending, setPending] = useState<PendingMove | null>(null);

  const report = (call: Promise<Result<unknown>>) => reportTo(call, setMessage);

  const grid = useRef<GridHandle>(null);
  const [stepDrag, setStepDragState] = useState<StepDrag | null>(null);
  const stepDragRef = useRef<StepDrag | null>(null);
  const setStepDrag = (d: StepDrag | null) => {
    stepDragRef.current = d;
    setStepDragState(d);
  };

  useEffect(() => {
    if (!stepDrag) return;
    const move = (e: PointerEvent) => {
      const d = stepDragRef.current;
      if (!d) return;
      const target = grid.current?.slotAt(e.clientX, e.clientY) ?? null;
      setStepDrag({ ...d, x: e.clientX, y: e.clientY, target });
    };
    const up = () => {
      const d = stepDragRef.current;
      setStepDrag(null);
      if (d?.target) void report(window.api.scheduleStep(d.step.id, d.target));
    };
    const cancel = () => setStepDrag(null);
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
    window.addEventListener("blur", cancel);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
      window.removeEventListener("blur", cancel);
    };
    // Bound once per drag; the listeners read the latest drag from stepDragRef.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stepDrag !== null]);

  const dropTarget = stepDrag?.target
    ? {
        date: stepDrag.target.date,
        range: {
          start: stepDrag.target.start,
          end: fromMinutes(
            Math.min(
              toMinutes(stepDrag.target.start) +
                (stepDrag.step.minutes ?? DEFAULT_STEP_MINUTES),
              LAST_MINUTE,
            ),
          ),
        },
        color: occurrenceColor(data, {
          categoryId: null,
          courseId: stepDrag.assignment.courseId,
        }),
      }
    : null;

  /** Changes an occurrence; see patchForScope for what 全部 means. */
  const updateOccurrence = (
    occ: Occurrence,
    patch: Partial<EventInput>,
    scope: Scope,
  ) => window.api.updateEvent(occ.id, patchForScope(occ, patch, scope), scope);

  /** A change made on the grid; a failure shows as a toast. */
  const saveOccurrence = (
    occ: Occurrence,
    patch: Partial<EventInput>,
    scope: Scope,
  ) => report(updateOccurrence(occ, patch, scope));

  function moveOrAsk(occ: Occurrence, patch: Partial<EventInput>) {
    if (occ.repeat) setPending({ occ, patch });
    else void saveOccurrence(occ, patch, { mode: "all" });
  }

  return (
    <div className="flex h-full flex-col">
      {header(
        <WeekHeader
          weekStart={weekStart}
          onWeek={setAnchor}
          onToday={() => setAnchor(today)}
        />,
      )}

      {notice && (
        <div className="flex items-center gap-3 border-b border-line bg-surface px-5 py-2 text-[13px]">
          <span>{notice}</span>
          <Button className="ml-auto" onClick={onDismissNotice}>
            知道了
          </Button>
        </div>
      )}

      <div className="flex min-h-0 flex-1">
        <WeekView
          handle={grid}
          dropTarget={dropTarget}
          onOpenAssignment={onOpenAssignment}
          data={data}
          weekStart={weekStart}
          today={today}
          now={now}
          onCreate={(date, range) =>
            setEditing({
              kind: "new",
              initial: {
                title: "",
                categoryId: null,
                notes: "",
                date,
                ...range,
                repeat: null,
              },
            })
          }
          onOpen={(occ) =>
            setEditing({ kind: "edit", occ, initial: toInput(occ) })
          }
          onMove={(occ, date, range) => moveOrAsk(occ, { date, ...range })}
          preview={
            pending && {
              occ: pending.occ,
              date: pending.patch.date ?? pending.occ.occurrenceDate,
              range: {
                start: pending.patch.start ?? pending.occ.start,
                end: pending.patch.end ?? pending.occ.end,
              },
            }
          }
          onResize={(occ, end) =>
            moveOrAsk(occ, { end, date: occ.occurrenceDate })
          }
        />
        {showAssignments && (
          <AssignmentPanel
            data={data}
            onOpen={onOpenAssignment}
            onDragStep={(step, assignment, at) =>
              setStepDrag({ step, assignment, ...at, target: null })
            }
          />
        )}
      </div>

      {stepDrag && (
        <div
          className="pointer-events-none fixed z-20 rounded-md bg-ink px-2 py-1 text-[12px] text-surface shadow-lg"
          style={{ left: stepDrag.x + 12, top: stepDrag.y + 12 }}
        >
          {stepDrag.step.title}
        </div>
      )}

      {pending && (
        <div className="fixed bottom-6 left-1/2 z-10 flex -translate-x-1/2 items-center gap-1 rounded-xl border border-line bg-surface py-2 pr-2 pl-4 shadow-[0_12px_40px_-12px_rgb(31_43_46/0.35)]">
          <span className="mr-2 text-[13px]">
            「{pending.occ.title}」要改哪些？
          </span>
          <Button onClick={() => setPending(null)}>取消</Button>
          <Button
            onClick={() => {
              void saveOccurrence(pending.occ, pending.patch, {
                mode: "single",
                occurrenceDate: pending.occ.occurrenceDate,
              });
              setPending(null);
            }}
          >
            只改這次
          </Button>
          <Button
            variant="primary"
            onClick={() => {
              void saveOccurrence(pending.occ, pending.patch, { mode: "all" });
              setPending(null);
            }}
          >
            全部
          </Button>
        </div>
      )}

      {toast && !pending && (
        <Toast
          key={toast.id}
          text={toast.text}
          onClose={() => setMessage(null)}
        />
      )}

      {editing && (
        <EventEditor
          categories={data.categories}
          initial={editing.initial}
          existing={
            editing.kind === "edit"
              ? {
                  occurrenceDate: editing.occ.occurrenceDate,
                  repeating: editing.occ.repeat !== null,
                }
              : null
          }
          // The editor shows its own errors. An edit sends only what the student changed, so
          // a change the AI made meanwhile to another field stays.
          onSave={(input, scope) => {
            if (editing.kind === "new") return window.api.addEvent(input);
            const patch = changedFields(editing.initial, input);
            return Object.keys(patch).length === 0
              ? Promise.resolve({ ok: true, value: undefined })
              : updateOccurrence(editing.occ, patch, scope);
          }}
          onDelete={(scope) =>
            editing.kind === "edit"
              ? window.api.deleteEvent(editing.occ.id, scope)
              : Promise.resolve({ ok: true, value: undefined })
          }
          onClose={() => setEditing(null)}
          onAskAi={editing.kind === "new" ? onAskAi : undefined}
        />
      )}
    </div>
  );
}
