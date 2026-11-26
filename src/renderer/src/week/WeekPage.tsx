import { useState, type ReactNode } from "react";
import type { AppState, Result } from "../../../shared/api";
import {
  weekStart as startOfWeek,
  type Occurrence,
} from "../../../shared/calendar";
import type { EventInput, Scope } from "../../../shared/types";
import { Button, report as reportTo, Toast, type ToastMessage } from "../ui";
import { useClock } from "./clock";
import { EventEditor } from "./EventEditor";
import { changedFields, patchForScope } from "./scope";
import { WeekHeader } from "./WeekHeader";
import { WeekView } from "./WeekView";

type Editing =
  | { kind: "new"; initial: EventInput }
  | { kind: "edit"; occ: Occurrence; initial: EventInput };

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
}: Props) {
  const { data } = state;
  const { today, minutes: now } = useClock();
  // Any date in the week on screen; the week itself follows the 每週第一天 setting.
  const [anchor, setAnchor] = useState(today);
  const weekStart = startOfWeek(anchor, data.settings.weekStartsOn);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [pending, setPending] = useState<PendingMove | null>(null);

  const report = (call: Promise<Result<unknown>>) => reportTo(call, setMessage);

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
          today={today}
          weekStartsOn={data.settings.weekStartsOn}
          onDate={setAnchor}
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
      </div>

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
        />
      )}
    </div>
  );
}
