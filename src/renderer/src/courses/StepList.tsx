import { useState } from "react";
import type { Result } from "../../../shared/api";
import type { Step } from "../../../shared/types";
import { Button } from "../ui/Button";
import { inputClass } from "../ui/Field";

type Props = {
  assignmentId: string;
  steps: Step[];
  onMessage: (message: string) => void;
  historyVersion: number;
  /** Asks the AI to split the 作業 into 步驟. */
  onAskAi: () => void;
};

/** Minutes as typed: a whole number, or nothing. */
function minutesOf(text: string): number | null {
  const n = Number(text);
  return text.trim() === "" || !Number.isFinite(n) ? null : Math.round(n);
}

function Row({
  step,
  report,
}: {
  step: Step;
  report: (r: Promise<Result<unknown>>) => Promise<boolean>;
}) {
  const [title, setTitle] = useState(step.title);
  const [minutes, setMinutes] = useState(step.minutes?.toString() ?? "");
  const savedMinutes = step.minutes?.toString() ?? "";

  return (
    <li className="group flex items-center gap-2 py-1">
      <input
        type="checkbox"
        aria-label={step.title}
        className="size-4 shrink-0 accent-ink"
        checked={step.done}
        onChange={(e) =>
          void report(
            window.api.updateStep(step.id, { done: e.target.checked }),
          )
        }
      />
      <input
        aria-label="步驟名稱"
        className={`${inputClass} h-8 border-transparent hover:border-line-strong ${step.done ? "text-ink-faint line-through" : ""}`}
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        onBlur={() => {
          if (title !== step.title)
            void report(window.api.updateStep(step.id, { title })).then(
              (ok) => !ok && setTitle(step.title),
            );
        }}
      />
      <input
        aria-label="預估分鐘"
        inputMode="numeric"
        placeholder="分鐘"
        className={`${inputClass} h-8 max-w-20 text-right font-num`}
        value={minutes}
        onChange={(e) => setMinutes(e.target.value)}
        onBlur={() => {
          const next = minutesOf(minutes);
          if (next !== step.minutes)
            void report(window.api.updateStep(step.id, { minutes: next })).then(
              (ok) => !ok && setMinutes(savedMinutes),
            );
        }}
      />
      <span className="text-[12px] text-ink-faint">分</span>
      <button
        type="button"
        aria-label={`刪除步驟 ${step.title}`}
        className="rounded px-1.5 text-ink-faint opacity-0 group-hover:opacity-100 hover:bg-danger/8 hover:text-danger focus:opacity-100"
        onClick={() => void report(window.api.deleteStep(step.id))}
      >
        ✕
      </button>
    </li>
  );
}

/** A 作業's 步驟: tick off, rename, estimate, remove, add. */
export function StepList({
  assignmentId,
  steps,
  onMessage,
  historyVersion,
  onAskAi,
}: Props) {
  const [title, setTitle] = useState("");
  const [minutes, setMinutes] = useState("");
  /** Shows a failure; resolves to whether the call worked. */
  const report = (r: Promise<Result<unknown>>) =>
    r.then((x) => {
      if (!x.ok) onMessage(x.error);
      return x.ok;
    });

  return (
    <section>
      <div className="mb-2 flex items-center justify-between">
        <h2 className="text-[15px] font-semibold">步驟</h2>
        <Button onClick={onAskAi}>AI 拆步驟</Button>
      </div>
      {steps.length > 0 && (
        <ul className="mb-2">
          {steps.map((s) => (
            <Row key={`${s.id}-${historyVersion}`} step={s} report={report} />
          ))}
        </ul>
      )}
      <form
        className="flex items-center gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void window.api
            .addStep(assignmentId, { title, minutes: minutesOf(minutes) })
            .then((r) => {
              if (!r.ok) return onMessage(r.error);
              setTitle("");
              setMinutes("");
            });
        }}
      >
        <input
          aria-label="新步驟"
          placeholder="例如：找資料"
          className={inputClass}
          value={title}
          onChange={(e) => setTitle(e.target.value)}
        />
        <input
          aria-label="新步驟預估分鐘"
          inputMode="numeric"
          placeholder="分鐘"
          className={`${inputClass} max-w-20 text-right font-num`}
          value={minutes}
          onChange={(e) => setMinutes(e.target.value)}
        />
        <Button type="submit">新增步驟</Button>
      </form>
      <p className="mt-2 text-[12px] text-ink-soft">
        在週曆右側的作業欄，把步驟拖到時段上就能排進週曆。
      </p>
    </section>
  );
}
