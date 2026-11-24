import { useLayoutEffect, useRef, useState } from "react";
import type { Result } from "../../../shared/api";
import type { Category, EventInput, Scope } from "../../../shared/types";
import { Button, Field, inputClass } from "../ui";

type Props = {
  categories: Category[];
  initial: EventInput;
  /** Set when editing an existing 行程. */
  existing: { occurrenceDate: string; repeating: boolean } | null;
  onSave: (input: EventInput, scope: Scope) => Promise<Result<unknown>>;
  onDelete: (scope: Scope) => Promise<Result<unknown>>;
  onClose: () => void;
  /** New 行程 only: hands the time range, and the title if typed, to the AI. */
  onAskAi?: (
    range: { date: string; start: string; end: string },
    text: string,
  ) => void;
};

type Asking = null | "save" | "delete";

export function EventEditor({
  categories,
  initial,
  existing,
  onSave,
  onDelete,
  onClose,
  onAskAi,
}: Props) {
  const [form, setForm] = useState<EventInput>(initial);
  const [asking, setAsking] = useState<Asking>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Set at once, so a second submit in the same tick is ignored too.
  const working = useRef(false);
  const repeating = existing?.repeating ?? false;

  // A modal dialog: focus stays inside, the page behind is inert, and Esc asks to cancel.
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    dialog.current?.showModal();
  }, []);

  /** Esc or a click outside: backs out of 只改這次/全部 first, and waits for a save to finish. */
  function dismiss() {
    if (busy) return;
    if (asking) setAsking(null);
    else onClose();
  }

  const set = <K extends keyof EventInput>(key: K, value: EventInput[K]) =>
    setForm((f) => ({ ...f, [key]: value }));

  async function finish(call: () => Promise<Result<unknown>>) {
    if (working.current) return;
    working.current = true;
    setBusy(true);
    const r = await call();
    working.current = false;
    setBusy(false);
    if (r.ok) onClose();
    else {
      setAsking(null);
      setError(r.error);
    }
  }

  const single = (): Scope =>
    existing
      ? { mode: "single", occurrenceDate: existing.occurrenceDate }
      : { mode: "all" };

  function save() {
    if (repeating) setAsking("save");
    else void finish(() => onSave(form, { mode: "all" }));
  }

  function remove() {
    if (repeating) setAsking("delete");
    else void finish(() => onDelete({ mode: "all" }));
  }

  function choose(scope: Scope) {
    if (asking === "save") void finish(() => onSave(form, scope));
    else void finish(() => onDelete(scope));
  }

  return (
    <dialog
      ref={dialog}
      aria-label={existing ? "編輯行程" : "新增行程"}
      className="m-auto w-[480px] rounded-xl border border-line bg-surface p-0 text-ink shadow-[0_12px_40px_-12px_rgb(31_43_46/0.35)] backdrop:bg-ink/20"
      onCancel={(e) => {
        e.preventDefault();
        dismiss();
      }}
      // Closed by the browser itself (an Esc it would not let the page hold back).
      onClose={onClose}
      // The form fills the dialog, so a press on the dialog itself is on the backdrop.
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) dismiss();
      }}
    >
      <form
        className="p-5"
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <Field label="標題">
          <input
            autoFocus
            className={`${inputClass} h-10 text-[16px]`}
            value={form.title}
            onChange={(e) => set("title", e.target.value)}
          />
        </Field>

        <div className="mt-3 grid grid-cols-[1.25fr_1fr_1fr] gap-2">
          <Field label="日期">
            <input
              type="date"
              className={inputClass}
              value={form.date}
              onChange={(e) => set("date", e.target.value)}
            />
          </Field>
          <Field label="開始">
            <input
              type="time"
              step={300}
              className={inputClass}
              value={form.start}
              onChange={(e) => set("start", e.target.value)}
            />
          </Field>
          <Field label="結束">
            <input
              type="time"
              step={300}
              className={inputClass}
              value={form.end}
              onChange={(e) => set("end", e.target.value)}
            />
          </Field>
        </div>

        <Field label="類別" className="mt-3">
          <select
            className={inputClass}
            value={form.categoryId ?? ""}
            onChange={(e) => set("categoryId", e.target.value || null)}
          >
            <option value="">未分類</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </Field>

        <div className="mt-3 flex h-9 items-center gap-3">
          <label className="flex items-center gap-2 text-[13px]">
            <input
              type="checkbox"
              checked={form.repeat !== null}
              onChange={(e) =>
                set("repeat", e.target.checked ? { until: null } : null)
              }
            />
            每週重複
          </label>
          {form.repeat && (
            <label className="flex items-center gap-2 text-[13px] text-ink-soft">
              直到
              <input
                type="date"
                aria-label="重複結束日期"
                className={`${inputClass} w-40`}
                value={form.repeat.until ?? ""}
                onChange={(e) =>
                  set("repeat", { until: e.target.value || null })
                }
              />
            </label>
          )}
        </div>

        <Field label="備註" className="mt-3">
          <textarea
            rows={2}
            className={`${inputClass} h-auto py-2`}
            value={form.notes}
            onChange={(e) => set("notes", e.target.value)}
          />
        </Field>

        {error && (
          <p role="alert" className="mt-3 text-[13px] text-danger">
            {error}
          </p>
        )}

        <div className="mt-5 flex items-center justify-end gap-1">
          {asking ? (
            <>
              <span className="mr-auto text-[13px] text-ink-soft">
                {asking === "save" ? "要修改哪些？" : "要刪除哪些？"}
              </span>
              <Button disabled={busy} onClick={() => setAsking(null)}>
                取消
              </Button>
              <Button disabled={busy} onClick={() => choose(single())}>
                {asking === "save" ? "只改這次" : "只刪這次"}
              </Button>
              <Button
                variant={asking === "delete" ? "danger" : "primary"}
                disabled={busy}
                onClick={() => choose({ mode: "all" })}
              >
                全部
              </Button>
            </>
          ) : (
            <>
              {!existing && onAskAi && (
                <Button
                  className="mr-auto"
                  disabled={busy}
                  onClick={() => {
                    const { date, start, end, title } = form;
                    onClose();
                    onAskAi({ date, start, end }, title.trim());
                  }}
                >
                  交給 AI
                </Button>
              )}
              {existing && (
                <Button
                  variant="danger"
                  className="mr-auto"
                  disabled={busy}
                  onClick={remove}
                >
                  刪除
                </Button>
              )}
              <Button disabled={busy} onClick={onClose}>
                取消
              </Button>
              <Button type="submit" variant="primary" disabled={busy}>
                儲存
              </Button>
            </>
          )}
        </div>
      </form>
    </dialog>
  );
}
