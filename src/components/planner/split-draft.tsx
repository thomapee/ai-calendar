"use client";

import Link from "next/link";
import { useState, useTransition, type FormEvent } from "react";
import {
  confirmSplitDraftAction,
  discardDraftAction,
  splitItemAction,
} from "@/app/actions/capture";
import {
  buttonClass,
  ErrorText,
  inputClass,
  useAction,
} from "@/components/use-action";
import { SAVE_FAILED } from "@/lib/messages";

export type SplitDraftData = {
  id: string;
  steps: Array<{ title: string; minutes: number }>;
};

const MIN_STEPS = 2;
const TOO_FEW = "至少需要 2 個步驟";
const NEW_STEP_MINUTES = 30;

type Failure = { message: string; noKey: boolean; retryable: boolean };

/** `拆一下`: asks the model for steps; the draft then arrives with the refreshed page. */
export function SplitButton({ itemId }: { itemId: string }) {
  const [pending, startTransition] = useTransition();
  const [failure, setFailure] = useState<Failure | null>(null);

  function split() {
    setFailure(null);
    startTransition(async () => {
      try {
        const r = await splitItemAction(itemId);
        if (!r.ok) {
          setFailure({
            message: r.error,
            noKey: r.code === "no_key",
            retryable: r.retryable,
          });
        }
      } catch {
        setFailure({ message: SAVE_FAILED, noKey: false, retryable: true });
      }
    });
  }

  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <button
        type="button"
        className={buttonClass}
        disabled={pending}
        onClick={split}
      >
        拆一下
      </button>
      <span role="status">{pending ? "AI 讀取中…" : ""}</span>
      {failure && (
        <span
          role="alert"
          className="flex flex-wrap items-center gap-2 text-red-600 dark:text-red-400"
        >
          <span>{failure.message}</span>
          {failure.noKey && (
            <Link href="/settings" className="underline">
              前往設定
            </Link>
          )}
          {failure.retryable && (
            <button
              type="button"
              className={buttonClass}
              disabled={pending}
              onClick={split}
            >
              重試
            </button>
          )}
        </span>
      )}
    </div>
  );
}

type Row = { title: string; minutes: string };

/** One pending split draft: editable steps, confirm and discard. */
export function SplitDraft({ draft }: { draft: SplitDraftData }) {
  const [rows, setRows] = useState<Row[]>(() =>
    draft.steps.map((s) => ({ title: s.title, minutes: String(s.minutes) })),
  );
  const [tooFew, setTooFew] = useState(false);
  const { error, pending, run } = useAction();

  function patch(index: number, change: Partial<Row>) {
    setRows((all) =>
      all.map((r, i) => (i === index ? { ...r, ...change } : r)),
    );
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (rows.length < MIN_STEPS) {
      setTooFew(true);
      return;
    }
    setTooFew(false);
    run(() =>
      confirmSplitDraftAction({
        draftId: draft.id,
        steps: rows.map((r) => ({
          title: r.title.trim(),
          minutes: Number(r.minutes),
        })),
      }),
    );
  }

  return (
    <form
      method="post"
      onSubmit={onSubmit}
      className="flex flex-col gap-2 rounded border border-zinc-300 p-3 dark:border-zinc-700"
    >
      <ul className="flex flex-col gap-2">
        {rows.map((row, index) => (
          <li key={index} className="flex flex-wrap items-center gap-2">
            <input
              value={row.title}
              maxLength={80}
              aria-label={`步驟 ${index + 1} 名稱`}
              onChange={(e) => patch(index, { title: e.target.value })}
              className={`${inputClass} min-w-0 flex-1`}
            />
            <input
              type="number"
              value={row.minutes}
              min={5}
              max={600}
              aria-label={`步驟 ${index + 1} 分鐘`}
              onChange={(e) => patch(index, { minutes: e.target.value })}
              className={`${inputClass} w-16`}
            />
            <button
              type="button"
              className={buttonClass}
              aria-label={`移除步驟 ${index + 1}`}
              disabled={pending}
              onClick={() => {
                setTooFew(false);
                setRows((all) => all.filter((_, i) => i !== index));
              }}
            >
              移除
            </button>
          </li>
        ))}
      </ul>
      <ErrorText error={tooFew ? TOO_FEW : error} />
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className={buttonClass}
          disabled={pending}
          onClick={() =>
            setRows((all) => [
              ...all,
              { title: "", minutes: String(NEW_STEP_MINUTES) },
            ])
          }
        >
          加入步驟
        </button>
        <button type="submit" className={buttonClass} disabled={pending}>
          加入待安排
        </button>
        <button
          type="button"
          className={buttonClass}
          disabled={pending}
          onClick={() => run(() => discardDraftAction(draft.id))}
        >
          捨棄
        </button>
      </div>
    </form>
  );
}
