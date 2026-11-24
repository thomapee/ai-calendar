import { useState } from "react";
import type { StepPatch } from "../../../shared/api";
import type { Step } from "../../../shared/types";
import { Button, inputClass, report, useDraft } from "../ui";

type Props = {
  assignmentId: string;
  steps: Step[];
  onMessage: (message: string) => void;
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
  onMessage,
}: {
  step: Step;
  onMessage: (message: string) => void;
}) {
  const title = useDraft(step.title);
  const minutes = useDraft(step.minutes?.toString() ?? "");
  const update = (patch: StepPatch) =>
    report(window.api.updateStep(step.id, patch), onMessage);

  return (
    <li className="group flex items-center gap-2 py-1">
      <input
        type="checkbox"
        aria-label={step.title}
        className="size-4 shrink-0 accent-ink"
        checked={step.done}
        onChange={(e) => void update({ done: e.target.checked })}
      />
      <input
        aria-label="步驟名稱"
        className={`${inputClass} h-8 border-transparent hover:border-line-strong ${step.done ? "text-ink-faint line-through" : ""}`}
        value={title.value}
        onChange={(e) => title.set(e.target.value)}
        onBlur={() => void title.commit((next) => update({ title: next }))}
      />
      <input
        aria-label="預估分鐘"
        inputMode="numeric"
        placeholder="分鐘"
        className={`${inputClass} h-8 max-w-20 text-right font-num`}
        value={minutes.value}
        onChange={(e) => minutes.set(e.target.value)}
        onBlur={() =>
          void minutes.commit((text) => {
            const next = minutesOf(text);
            return next === step.minutes
              ? Promise.resolve(true)
              : update({ minutes: next });
          })
        }
      />
      <span className="text-[12px] text-ink-faint">分</span>
      <button
        type="button"
        aria-label={`刪除步驟 ${step.title}`}
        className="rounded px-1.5 text-ink-faint opacity-0 group-hover:opacity-100 hover:bg-danger/8 hover:text-danger focus:opacity-100"
        onClick={() => void report(window.api.deleteStep(step.id), onMessage)}
      >
        ✕
      </button>
    </li>
  );
}

/** A 作業's 步驟: tick off, rename, estimate, remove, add. */
export function StepList({ assignmentId, steps, onMessage, onAskAi }: Props) {
  const [title, setTitle] = useState("");
  const [minutes, setMinutes] = useState("");

  return (
    <section>
      <div className="mb-2 flex items-center justify-between">
        <h2 className="text-[15px] font-semibold">步驟</h2>
        <Button onClick={onAskAi}>AI 拆步驟</Button>
      </div>
      {steps.length > 0 && (
        <ul className="mb-2">
          {steps.map((s) => (
            <Row key={s.id} step={s} onMessage={onMessage} />
          ))}
        </ul>
      )}
      <form
        className="flex items-center gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void report(
            window.api.addStep(assignmentId, {
              title,
              minutes: minutesOf(minutes),
            }),
            onMessage,
          ).then((ok) => {
            if (!ok) return;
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
