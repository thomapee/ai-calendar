"use client";

import { useRouter } from "next/navigation";
import {
  useRef,
  useState,
  type ChangeEvent,
  type ClipboardEvent,
  type DragEvent,
} from "react";
import {
  confirmTimetableDraftAction,
  discardDraftAction,
} from "@/app/actions/capture";
import { postCapture } from "@/components/planner/ai-client";
import { prepareImage } from "@/components/planner/image-prep";
import {
  buttonClass,
  ErrorText,
  inputClass,
  useAction,
} from "@/components/use-action";
import { SAVE_FAILED } from "@/lib/messages";
import { WEEKDAY_CHARS } from "@/lib/time";
import type { SessionCard } from "@/server/ai/capture";

export type TimetableDraftData = { id: string; sessions: SessionCard[] };
type Summary = { courses: number; sessions: number };
type Row = {
  key: number;
  weekday: number;
  start: string;
  end: string;
  courseName: string;
  location: string;
};

function TimetableDraft({
  draft,
  onDone,
}: {
  draft: TimetableDraftData;
  onDone: (summary: Summary) => void;
}) {
  const [rows, setRows] = useState<Row[]>(() =>
    draft.sessions.map((s, key) => ({
      key,
      weekday: s.weekday,
      start: s.start,
      end: s.end,
      courseName: s.courseName ?? "",
      location: s.location ?? "",
    })),
  );
  const { error, pending, run } = useAction();

  const edit = (key: number, patch: Partial<Row>) =>
    setRows((all) => all.map((r) => (r.key === key ? { ...r, ...patch } : r)));

  function confirm() {
    run(async () => {
      const result = await confirmTimetableDraftAction({
        draftId: draft.id,
        rows: rows.map((r) => ({
          courseName: r.courseName,
          weekday: r.weekday,
          start: r.start,
          end: r.end,
          location: r.location === "" ? null : r.location,
        })),
      });
      if (result.ok) onDone(result.data);
      return result;
    });
  }

  return (
    <div className="flex flex-col gap-2 rounded border border-zinc-300 p-3 dark:border-zinc-700">
      <ul className="flex flex-col gap-2">
        {rows.map((r) => (
          <li key={r.key} className="flex flex-wrap items-center gap-2">
            <select
              aria-label="星期"
              value={r.weekday}
              onChange={(e) => edit(r.key, { weekday: Number(e.target.value) })}
              className={inputClass}
            >
              {WEEKDAY_CHARS.map((label, i) => (
                <option key={label} value={i + 1}>
                  {label}
                </option>
              ))}
            </select>
            <input
              aria-label="開始"
              type="time"
              value={r.start}
              onChange={(e) => edit(r.key, { start: e.target.value })}
              className={inputClass}
            />
            <input
              aria-label="結束"
              type="time"
              value={r.end}
              onChange={(e) => edit(r.key, { end: e.target.value })}
              className={inputClass}
            />
            <input
              aria-label="課程名稱"
              maxLength={40}
              value={r.courseName}
              onChange={(e) => edit(r.key, { courseName: e.target.value })}
              className={`${inputClass} w-36`}
            />
            <input
              aria-label="教室"
              maxLength={40}
              value={r.location}
              onChange={(e) => edit(r.key, { location: e.target.value })}
              className={`${inputClass} w-24`}
            />
            <button
              type="button"
              className={buttonClass}
              onClick={() =>
                setRows((all) => all.filter((x) => x.key !== r.key))
              }
            >
              移除
            </button>
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          className={buttonClass}
          disabled={pending || rows.length === 0}
          onClick={confirm}
        >
          加入課表
        </button>
        <button
          type="button"
          className={buttonClass}
          disabled={pending}
          onClick={() => run(() => discardDraftAction(draft.id))}
        >
          捨棄
        </button>
        <ErrorText error={error} />
      </div>
    </div>
  );
}

/** Imports a timetable screenshot: capture, review the rows, then add them. */
export function TimetableImport({ drafts }: { drafts: TimetableDraftData[] }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  /** The failed file and the ones after it, kept when the failure may pass. */
  const [retry, setRetry] = useState<File[] | null>(null);
  const busyRef = useRef(false);
  const router = useRouter();

  async function importFiles(files: File[]) {
    const images = files.filter((f) => f.type.startsWith("image/"));
    if (images.length === 0 || busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setMessage(null);
    setFailed(false);
    setRetry(null);
    try {
      for (const [index, file] of images.entries()) {
        const prepared = await prepareImage(file);
        if (!prepared.ok) {
          setFailed(true);
          setMessage(prepared.error);
          return;
        }
        const result = await postCapture({
          image: { mediaType: prepared.mediaType, base64: prepared.base64 },
        });
        if (!result.ok) {
          setFailed(true);
          setMessage(result.error);
          if (result.retryable) setRetry(images.slice(index));
          return;
        }
        if (result.data === null) {
          setMessage("沒有找到課表");
          continue;
        }
        // A Route Handler's revalidation reaches the page only on the next request.
        router.refresh();
        if (result.data.kind !== "timetable") {
          setMessage("這張圖不像課表，已改放到日曆的「丟給 AI」");
        }
      }
    } catch {
      setFailed(true);
      setMessage(SAVE_FAILED);
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  function onPick(event: ChangeEvent<HTMLInputElement>) {
    const input = event.currentTarget;
    const files = Array.from(input.files ?? []);
    input.value = "";
    void importFiles(files);
  }

  function onPaste(event: ClipboardEvent<HTMLElement>) {
    const files = Array.from(event.clipboardData.files);
    if (!files.some((f) => f.type.startsWith("image/"))) return;
    event.preventDefault();
    void importFiles(files);
  }

  function onDrop(event: DragEvent<HTMLElement>) {
    if (event.dataTransfer.files.length === 0) return;
    event.preventDefault();
    void importFiles(Array.from(event.dataTransfer.files));
  }

  return (
    <div
      className="flex flex-col gap-2"
      onPaste={onPaste}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes("Files")) e.preventDefault();
      }}
      onDrop={onDrop}
    >
      <label className="flex flex-wrap items-center gap-2 text-sm">
        從課表截圖匯入
        <input
          type="file"
          accept="image/png,image/jpeg,image/webp"
          disabled={busy}
          onChange={onPick}
          className="min-w-0 text-sm"
        />
      </label>
      <p
        role={failed ? "alert" : "status"}
        className={`text-sm ${failed ? "text-red-600 dark:text-red-400" : ""}`}
      >
        {busy ? "AI 處理中…" : (message ?? "")}
      </p>
      {retry && !busy && (
        <button
          type="button"
          className={`${buttonClass} self-start`}
          onClick={() => void importFiles(retry)}
        >
          重試
        </button>
      )}
      {drafts.map((d) => (
        <TimetableDraft
          key={d.id}
          draft={d}
          onDone={(s) => {
            setFailed(false);
            setMessage(`已加入 ${s.courses} 門課、${s.sessions} 個上課時間`);
          }}
        />
      ))}
    </div>
  );
}
