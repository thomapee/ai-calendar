"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import {
  applyPreviewAction,
  cancelPreviewAction,
} from "@/app/actions/previews";
import { buttonClass, ErrorText } from "@/components/use-action";
import { ALREADY_DECIDED, REPLACED, SAVE_FAILED } from "@/lib/messages";
import type { Conflict } from "@/server/previews/previews";
import type { PreviewRowView } from "@/server/previews/view";

const OP_LABEL = { add: "新增", move: "移動", remove: "刪除" } as const;
const SKIP_LABEL = "（將略過）";
const HINT = "想調整？直接告訴 AI 代理，例如「週六那段不要」。";

function rowText(row: PreviewRowView): string {
  const times =
    row.op === "add"
      ? row.toText
      : row.op === "move"
        ? `${row.fromText ?? ""} → ${row.toText ?? ""}`
        : row.fromText;
  return `${OP_LABEL[row.op]} ${row.title} ${times ?? ""}`.trim();
}

/**
 * Review of the agent's pending calendar changes, beside the grid so the ghosts stay visible.
 * `conflicts` and `token` are what the student sees and what Apply sends; the shell owns them
 * so the grid draws the same ones.
 */
export function PreviewPanel({
  preview,
  conflicts,
  token,
  onConflicts,
  onClose,
}: {
  preview: { id: string; summary: string; rows: PreviewRowView[] };
  conflicts: Conflict[];
  token: string;
  onConflicts: (conflicts: Conflict[], token: string) => void;
  onClose: () => void;
}) {
  // The acknowledgement is of one token; new conflicts bring a new token and so un-tick it.
  const [ackedToken, setAckedToken] = useState<string | null>(null);
  const acknowledged = ackedToken === token;
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const router = useRouter();
  const reasonsOf = new Map(conflicts.map((c) => [c.index, c.reasons]));
  const hasConflicts = conflicts.length > 0;

  function fail(message: string) {
    setError(message);
    // The preview is no longer pending: re-render so the page shows why and any newer proposal.
    if (message === REPLACED || message === ALREADY_DECIDED) router.refresh();
  }

  function apply() {
    startTransition(async () => {
      try {
        const result = await applyPreviewAction({
          previewId: preview.id,
          acknowledged: hasConflicts ? token : null,
        });
        if (result.ok) return onClose();
        fail(result.error);
        if (
          "conflicts" in result &&
          result.conflicts &&
          result.needsAck !== undefined
        ) {
          onConflicts(result.conflicts, result.needsAck);
        }
      } catch {
        setError(SAVE_FAILED);
      }
    });
  }

  function cancel() {
    startTransition(async () => {
      try {
        const result = await cancelPreviewAction(preview.id);
        if (result.ok) return onClose();
        fail(result.error);
      } catch {
        setError(SAVE_FAILED);
      }
    });
  }

  return (
    <section
      aria-labelledby="preview-heading"
      className="flex flex-col gap-3 rounded-lg border border-sky-400 bg-white p-4 shadow dark:bg-zinc-900"
    >
      <h2 id="preview-heading" className="text-lg font-semibold">
        {preview.summary}
      </h2>
      <ul className="flex flex-col gap-2 text-sm">
        {preview.rows.map((row) => {
          const reasons = reasonsOf.get(row.index) ?? [];
          const skipped = reasons.some((r) => r.status === "missing");
          return (
            <li key={row.index} className="flex flex-col gap-0.5">
              <span>
                {rowText(row)}
                {skipped && ` ${SKIP_LABEL}`}
              </span>
              {reasons.map((r, i) => (
                <span
                  // Two clashes can produce the same message; the list never reorders.
                  key={i}
                  className="text-red-600 dark:text-red-400"
                >
                  {r.message}
                </span>
              ))}
            </li>
          );
        })}
      </ul>
      {hasConflicts && (
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={acknowledged}
            onChange={(e) => setAckedToken(e.target.checked ? token : null)}
          />
          我知道有衝突，仍要套用
        </label>
      )}
      <ErrorText error={error} />
      <div className="flex gap-2">
        <button
          type="button"
          className={buttonClass}
          disabled={pending || (hasConflicts && !acknowledged)}
          onClick={apply}
        >
          套用
        </button>
        <button
          type="button"
          className={buttonClass}
          disabled={pending}
          onClick={cancel}
        >
          不套用
        </button>
        <button
          type="button"
          className={buttonClass}
          disabled={pending}
          onClick={onClose}
        >
          稍後再看
        </button>
      </div>
      <p className="text-xs text-zinc-500">{HINT}</p>
    </section>
  );
}
