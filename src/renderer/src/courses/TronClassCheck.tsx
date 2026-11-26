import { useEffect, useState } from "react";
import type {
  TronClassCheckItem,
  TronClassCheckResult,
  TronClassProgress,
} from "../../../shared/tronclass";
import { Button, useInlineError } from "../ui";

const items = (list: TronClassCheckItem[]) =>
  list.map((x) => `${x.course}：${x.title}`).join("、");

/** The result as lines; empty when nothing came in. */
function lines(r: TronClassCheckResult): string[] {
  return [
    r.newCourses.length ? `新增課程：${r.newCourses.join("、")}` : "",
    r.linkedCourses.length ? `連結課程：${r.linkedCourses.join("、")}` : "",
    r.newAssignments.length ? `新增作業：${items(r.newAssignments)}` : "",
    r.updatedAssignments.length
      ? `更新作業：${items(r.updatedAssignments)}`
      : "",
    r.submitted.length ? `已繳交：${items(r.submitted)}` : "",
    r.scheduledCourses.length
      ? `排進日曆：${r.scheduledCourses.join("、")}`
      : "",
  ].filter(Boolean);
}

/**
 * 「登入課程」: one click, no AI; main brings in the courses and 作業 and this shows what came
 * in. Files come with the 下載 buttons.
 */
export function TronClassCheck() {
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<TronClassProgress | null>(null);
  const [result, setResult] = useState<TronClassCheckResult | null>(null);
  const { error, setError } = useInlineError();

  useEffect(() => window.api.onTronClassProgress(setProgress), []);

  async function check() {
    setBusy(true);
    setProgress(null);
    setError(null);
    setResult(null);
    try {
      const r = await window.api.checkTronClass();
      if (r.ok) setResult(r.value);
      else setError(r.error);
    } finally {
      setBusy(false);
    }
  }

  const open = result !== null || error !== null;
  const summary = result ? lines(result) : [];
  const label = !busy
    ? "登入課程"
    : progress
      ? `讀取課程 ${progress.done}/${progress.total}`
      : "登入中…";
  return (
    <div className="relative">
      <Button onClick={() => void check()} disabled={busy}>
        {label}
      </Button>
      {open && (
        <section
          aria-label="TronClass 結果"
          className="absolute top-full left-0 z-20 mt-2 max-h-[70vh] w-96 overflow-auto rounded-lg border border-line bg-surface p-4 text-[13px] shadow-[0_4px_16px_rgb(31_43_46/0.16)]"
        >
          {error && (
            <p role="alert" className="text-danger">
              {error}
            </p>
          )}
          {result && (
            <div className="flex flex-col gap-2">
              {summary.length === 0 && result.notices.length === 0 && (
                <p className="text-ink-soft">沒有新的課程、作業或通知。</p>
              )}
              {summary.map((line) => (
                <p key={line}>{line}</p>
              ))}
              {result.notices.length > 0 && (
                <div>
                  <p className="font-semibold">
                    新通知（{result.notices.length}）
                  </p>
                  <ul className="mt-1 flex flex-col gap-1.5">
                    {result.notices.map((x, i) => (
                      <li key={i}>
                        [{x.where}] {x.title}
                        {x.time && (
                          <span className="text-ink-soft">（{x.time}）</span>
                        )}
                        {x.text && <p className="text-ink-soft">{x.text}</p>}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {result.errors.map((e) => (
                <p key={e.course + e.message} className="text-danger">
                  無法讀取 {e.course}：{e.message}
                </p>
              ))}
            </div>
          )}
          <Button
            className="mt-2"
            onClick={() => {
              setResult(null);
              setError(null);
            }}
          >
            關閉
          </Button>
        </section>
      )}
    </div>
  );
}
