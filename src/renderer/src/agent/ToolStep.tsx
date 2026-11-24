import { useMemo, useState } from "react";
import { APP_TOOL_LABELS, type ToolStepView } from "../../../shared/agent";
import { lineDiff, type DiffLine } from "./line-diff";

const TOOL_LABELS: Record<string, string> = {
  read: "讀取",
  write: "寫入",
  edit: "修改",
  ls: "列出",
  grep: "搜尋",
  find: "尋找",
  powershell: "PowerShell",
};

const LINE_STYLE: Record<DiffLine["kind"], string> = {
  same: "text-ink-soft",
  removed: "bg-danger/10 text-danger",
  added: "bg-green-600/10 text-green-800",
};
const LINE_MARK: Record<DiffLine["kind"], string> = {
  same: " ",
  removed: "-",
  added: "+",
};

function StatusMark({ status }: { status: ToolStepView["status"] }) {
  if (status === "running")
    return (
      <span
        role="status"
        aria-label="進行中"
        className="size-3 animate-spin rounded-full border-2 border-line-strong border-t-ink"
      />
    );
  return status === "done" ? (
    <span aria-label="完成" className="text-green-700">
      ✓
    </span>
  ) : (
    <span aria-label="失敗" className="text-danger">
      ✕
    </span>
  );
}

/** One tool call: a folded row; opened, the change as lines removed and added, or the output. */
export function ToolStep({ step }: { step: ToolStepView }) {
  const [open, setOpen] = useState(false);
  const label =
    TOOL_LABELS[step.tool] ?? APP_TOOL_LABELS[step.tool] ?? step.tool;
  // Worked out when opened and when the texts change, not on every streamed update.
  const before = step.change?.before;
  const after = step.change?.after;
  const diff = useMemo(
    () =>
      open && before !== undefined && after !== undefined
        ? lineDiff(before, after)
        : null,
    [open, before, after],
  );

  return (
    <div className="my-1.5 rounded-md border border-line text-[13px]">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left hover:bg-ink/4"
      >
        <span className="font-semibold">{label}</span>
        <span className="min-w-0 flex-1 truncate font-mono text-[12px] text-ink-soft">
          {step.summary}
        </span>
        <StatusMark status={step.status} />
      </button>
      {open && (
        <pre className="max-h-72 overflow-auto border-t border-line px-2.5 py-2 font-mono text-[12px] leading-relaxed whitespace-pre-wrap">
          {diff
            ? diff.map((l, i) => (
                <span key={i} className={`block ${LINE_STYLE[l.kind]}`}>
                  <span aria-hidden>{LINE_MARK[l.kind]} </span>
                  {l.text}
                </span>
              ))
            : step.output || "（沒有輸出）"}
        </pre>
      )}
    </div>
  );
}
