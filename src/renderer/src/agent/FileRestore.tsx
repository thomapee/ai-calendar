import { useState } from "react";
import type { FileRestoreSummary } from "../../../shared/agent";

const name = (p: string) => p.split(/[\\/]/).pop() ?? p;

/** 還原檔案 for a message whose turn changed files, then what it did. The work is in main. */
export function FileRestore({
  available,
  onRestore,
}: {
  /** The turn has files to restore and the AI is not working. */
  available: boolean;
  /** Resolves to what was done, or null when it failed (the panel shows the error). */
  onRestore: () => Promise<FileRestoreSummary | null>;
}) {
  const [summary, setSummary] = useState<FileRestoreSummary | null>(null);
  const [busy, setBusy] = useState(false);

  async function restore() {
    setBusy(true);
    setSummary(null);
    try {
      setSummary(await onRestore());
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      {available && (
        <button
          type="button"
          disabled={busy}
          title="把 AI 從這則訊息起用寫入、編輯或匯出 PDF 改過的檔案還原"
          onClick={() => void restore()}
          className="rounded px-1.5 text-[12px] text-ink-soft hover:bg-ink/6 hover:text-ink disabled:opacity-35"
        >
          還原檔案
        </button>
      )}
      {summary && (
        <div
          role="status"
          className="max-w-[90%] rounded-md bg-paper px-2.5 py-1.5 text-[12px] text-ink-soft"
        >
          <p>已還原 {summary.restored.length} 個檔案。</p>
          {summary.skipped.map((s) => (
            <p key={s.path} title={s.path}>
              未還原 {name(s.path)}：{s.reason}
            </p>
          ))}
          <p>
            PowerShell
            指令修改的檔案不在其中；它刪除的檔案在工作資料夾的「垃圾桶」。
          </p>
        </div>
      )}
    </>
  );
}
