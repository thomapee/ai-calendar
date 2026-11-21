import { useEffect, useState } from "react";
import type { AppState, Result } from "../../../shared/api";
import {
  weekStart as startOfWeek,
  type Occurrence,
} from "../../../shared/calendar";
import type { EventInput, Scope } from "../../../shared/types";
import { Button } from "../ui/Button";
import { EventEditor } from "./EventEditor";
import { shiftSeriesDate } from "./scope";
import { localToday } from "./today";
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
  onSettings: () => void;
};

const isTyping = (t: EventTarget | null) =>
  t instanceof HTMLElement &&
  ["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName);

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
  onSettings,
}: Props) {
  const { data } = state;
  const today = localToday();
  // Any date in the week on screen; the week itself follows the 每週第一天 setting.
  const [anchor, setAnchor] = useState(today);
  const weekStart = startOfWeek(anchor, data.settings.weekStartsOn);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [pending, setPending] = useState<PendingMove | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  async function report<T>(r: Promise<Result<T>>): Promise<Result<T>> {
    const result = await r;
    if (!result.ok) setMessage(result.error);
    return result;
  }

  async function undoRedo(which: "undo" | "redo") {
    const r = await window.api[which]();
    if (r.ok && r.value)
      setMessage(`${which === "undo" ? "已復原" : "已重做"}：${r.value}`);
    else if (!r.ok) setMessage(r.error);
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!e.ctrlKey || isTyping(e.target) || editing) return;
      const key = e.key.toLowerCase();
      if (key === "z" && !e.shiftKey) void undoRedo("undo");
      else if (key === "y" || (key === "z" && e.shiftKey))
        void undoRedo("redo");
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  /** Saves a change to an occurrence, shifting the series' first date for 全部. */
  function saveOccurrence(
    occ: Occurrence,
    patch: Partial<EventInput>,
    scope: Scope,
  ) {
    const p = { ...patch };
    if (scope.mode === "all" && occ.repeat && p.date)
      p.date = shiftSeriesDate(occ.date, occ.occurrenceDate, p.date);
    return report(window.api.updateEvent(occ.id, p, scope));
  }

  function moveOrAsk(occ: Occurrence, patch: Partial<EventInput>) {
    if (occ.repeat) setPending({ occ, patch });
    else void saveOccurrence(occ, patch, { mode: "all" });
  }

  return (
    <div className="flex h-full flex-col">
      <WeekHeader
        weekStart={weekStart}
        canUndo={state.canUndo}
        canRedo={state.canRedo}
        onWeek={setAnchor}
        onToday={() => setAnchor(today)}
        onUndo={() => void undoRedo("undo")}
        onRedo={() => void undoRedo("redo")}
        onSettings={onSettings}
      />

      {notice && (
        <div className="flex items-center gap-3 border-b border-line bg-surface px-5 py-2 text-[13px]">
          <span>{notice}</span>
          <Button className="ml-auto" onClick={onDismissNotice}>
            知道了
          </Button>
        </div>
      )}

      <WeekView
        data={data}
        weekStart={weekStart}
        today={today}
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

      {message && !pending && (
        <div
          role="status"
          className="fixed bottom-6 left-1/2 z-10 flex -translate-x-1/2 items-center gap-2 rounded-xl bg-ink py-2 pr-2 pl-4 text-[13px] text-surface"
        >
          {message}
          <button
            type="button"
            className="rounded-md px-2 py-1 hover:bg-white/10"
            onClick={() => setMessage(null)}
          >
            關閉
          </button>
        </div>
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
          onSave={(input, scope) =>
            editing.kind === "new"
              ? window.api.addEvent(input)
              : saveOccurrence(editing.occ, input, scope).then((r) => {
                  if (!r.ok) setMessage(null); // the editor shows the error itself
                  return r;
                })
          }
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
