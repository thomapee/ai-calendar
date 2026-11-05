"use client";

import Link from "next/link";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
} from "react";
import { captureAction } from "@/app/actions/capture";
import { buttonClass, inputClass } from "@/components/use-action";
import { SAVE_FAILED } from "@/lib/messages";
import { ItemDraft, type ItemDraftData } from "./draft-card";
import { prepareImage } from "./image-prep";

const NOTHING_FOUND = "沒有找到需要處理的事項";

type Request =
  | { text: string }
  | {
      image: {
        mediaType: "image/png" | "image/jpeg" | "image/webp";
        base64: string;
      };
    };
type Job = Request | { file: File };
type Failure = {
  message: string;
  noKey: boolean;
  retry: Job[] | null;
  /** Files left unprocessed when an account-level failure stopped the queue. */
  skipped: number;
};

/** Failures that belong to one file; the rest of the queue can go on. */
const PER_FILE_CODES = new Set(["bad_image", "invalid_input"]);
type FileError = { name: string; message: string };

const hasFiles = (e: DragEvent) =>
  Array.from(e.dataTransfer?.types ?? []).includes("Files");

function inEditableField(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  return (
    target.closest(
      'input, textarea, select, [contenteditable]:not([contenteditable="false"])',
    ) !== null ||
    (target instanceof HTMLElement && target.isContentEditable)
  );
}

/** Text or image capture, plus the pending item drafts it produced. */
export function CaptureBox({
  courses,
  tz,
  now,
  drafts,
  hasTimetableDraft = false,
}: {
  courses: Array<{ id: string; name: string }>;
  tz: string;
  now: number;
  drafts: ItemDraftData[];
  hasTimetableDraft?: boolean;
}) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [fileErrors, setFileErrors] = useState<FileError[]>([]);
  const [dragging, setDragging] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const busyRef = useRef(false);
  const queueRef = useRef<Job[]>([]);

  /** Works through the queue; a bad file is skipped, an AI failure stops it and keeps the rest for 重試. */
  const drain = useCallback(async () => {
    busyRef.current = true;
    setBusy(true);
    try {
      let job: Job | undefined;
      while ((job = queueRef.current.shift())) {
        let request: Request;
        if ("file" in job) {
          const prepared = await prepareImage(job.file);
          if (!prepared.ok) {
            const name = job.file.name || "圖片";
            setFileErrors((all) => [...all, { name, message: prepared.error }]);
            continue;
          }
          request = {
            image: { mediaType: prepared.mediaType, base64: prepared.base64 },
          };
        } else {
          request = job;
        }
        let result;
        try {
          result = await captureAction(request);
        } catch {
          result = {
            ok: false as const,
            code: "unavailable" as const,
            error: SAVE_FAILED,
            retryable: true,
          };
        }
        if (
          !result.ok &&
          "file" in job &&
          !result.retryable &&
          PER_FILE_CODES.has(result.code)
        ) {
          const { error: message } = result;
          const name = job.file.name || "圖片";
          setFileErrors((all) => [...all, { name, message }]);
          continue;
        }
        if (!result.ok) {
          const rest = queueRef.current;
          queueRef.current = [];
          setFailure({
            message: result.error,
            noKey: result.code === "no_key",
            retry: result.retryable ? [request, ...rest] : null,
            skipped: result.retryable ? 0 : rest.length,
          });
          return;
        }
        setNotice(result.data === null ? NOTHING_FOUND : null);
        if ("text" in request) {
          const sent = request.text;
          setText((current) => (current === sent ? "" : current));
        }
      }
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }, []);

  /** Adds jobs behind any that are running, or starts a fresh run. */
  const enqueue = useCallback(
    (jobs: Job[], fresh = true) => {
      queueRef.current.push(...jobs);
      if (busyRef.current) return;
      setFailure(null);
      setNotice(null);
      if (fresh) setFileErrors([]);
      void drain();
    },
    [drain],
  );

  useEffect(() => {
    function onPaste(e: ClipboardEvent) {
      const files = Array.from(e.clipboardData?.files ?? []).filter((f) =>
        f.type.startsWith("image/"),
      );
      if (files.length === 0) return;
      if (inEditableField(e.target)) {
        // Only the capture box takes pasted images, and never when text came along.
        const inBox = e.target === textareaRef.current;
        if (!inBox || e.clipboardData?.getData("text/plain")) return;
      }
      e.preventDefault();
      enqueue(files.map((file) => ({ file })));
    }
    let depth = 0;
    function onDragEnter(e: DragEvent) {
      if (!hasFiles(e)) return;
      depth += 1;
      setDragging(true);
    }
    function onDragOver(e: DragEvent) {
      if (hasFiles(e)) e.preventDefault();
    }
    function onDragLeave(e: DragEvent) {
      if (!hasFiles(e)) return;
      depth = Math.max(0, depth - 1);
      if (depth === 0) setDragging(false);
    }
    function onDrop(e: DragEvent) {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth = 0;
      setDragging(false);
      enqueue(
        Array.from(e.dataTransfer?.files ?? []).map((file) => ({ file })),
      );
    }
    document.addEventListener("paste", onPaste);
    window.addEventListener("dragenter", onDragEnter);
    window.addEventListener("dragover", onDragOver);
    window.addEventListener("dragleave", onDragLeave);
    window.addEventListener("drop", onDrop);
    return () => {
      document.removeEventListener("paste", onPaste);
      window.removeEventListener("dragenter", onDragEnter);
      window.removeEventListener("dragover", onDragOver);
      window.removeEventListener("dragleave", onDragLeave);
      window.removeEventListener("drop", onDrop);
    };
  }, [enqueue]);

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    enqueue([{ text }]);
  }

  function onPick(event: ChangeEvent<HTMLInputElement>) {
    const input = event.currentTarget;
    const files = Array.from(input.files ?? []);
    input.value = "";
    if (files.length > 0) enqueue(files.map((file) => ({ file })));
  }

  return (
    <section className="flex flex-col gap-3" aria-labelledby="capture-heading">
      <h2 id="capture-heading" className="text-lg font-semibold">
        隨手記
      </h2>
      <form method="post" onSubmit={onSubmit} className="flex flex-col gap-2">
        <textarea
          ref={textareaRef}
          aria-label="擷取內容"
          placeholder="貼上文字或截圖，或把圖片拖進來"
          value={text}
          disabled={busy}
          onChange={(e) => setText(e.target.value)}
          className={`${inputClass} min-h-20 w-full`}
        />
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="submit"
            className={buttonClass}
            disabled={busy || text.trim() === ""}
          >
            擷取
          </button>
          <input
            type="file"
            aria-label="選擇圖片"
            accept="image/png,image/jpeg,image/webp"
            multiple
            disabled={busy}
            onChange={onPick}
            className="min-w-0 text-sm"
          />
        </div>
      </form>
      <p role="status" className="text-sm">
        {busy ? "AI 讀取中…" : (notice ?? "")}
      </p>
      {fileErrors.length > 0 && (
        <ul
          role="alert"
          className="flex flex-col gap-1 text-sm text-red-600 dark:text-red-400"
        >
          {fileErrors.map((e, i) => (
            <li key={i}>
              <span>{e.name}</span>：<span>{e.message}</span>
            </li>
          ))}
        </ul>
      )}
      {failure && (
        <div
          role="alert"
          className="flex flex-wrap items-center gap-2 text-sm text-red-600 dark:text-red-400"
        >
          <span>{failure.message}</span>
          {failure.skipped > 0 && (
            <span>{`其餘 ${failure.skipped} 個檔案未處理`}</span>
          )}
          {failure.noKey && (
            <Link href="/settings" className="underline">
              前往設定
            </Link>
          )}
          {failure.retry && (
            <button
              type="button"
              className={buttonClass}
              disabled={busy}
              onClick={() => enqueue(failure.retry ?? [], false)}
            >
              重試
            </button>
          )}
        </div>
      )}
      {hasTimetableDraft && (
        <p className="flex flex-wrap items-center gap-2 text-sm">
          <span>已讀到一份課表。</span>
          <Link href="/settings" className="underline">
            到設定檢查課表
          </Link>
        </p>
      )}
      {drafts.map((draft) => (
        <ItemDraft
          key={draft.id}
          draft={draft}
          courses={courses}
          tz={tz}
          now={now}
        />
      ))}
      {dragging && (
        <div
          aria-hidden="true"
          className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center bg-black/50 text-xl text-white"
        >
          放開以擷取圖片
        </div>
      )}
    </section>
  );
}
