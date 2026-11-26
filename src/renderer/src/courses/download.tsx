import { useSyncExternalStore } from "react";
import type {
  TronClassDownloadInput,
  TronClassDownloadResult,
} from "../../../shared/tronclass";
import { Button } from "../ui";

/** Sent on `window` when a 下載 ends, so the file lists on screen read their folders again. */
export const FILES_CHANGED = "files-changed";

// The 下載 under way, by button; kept outside the components, so a run goes on showing on its
// button after the student leaves the course and comes back.
const running = new Set<string>();
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
const changed = () => {
  for (const listener of listeners) listener();
};

const keyOf = (input: TronClassDownloadInput) =>
  input === "all" ? "all" : `${input.courseId}:${input.kind}`;

/** One line for the toast: what came in, and the first thing that failed. */
export function downloadMessage(r: TronClassDownloadResult): string {
  const got = r.files.length
    ? `已下載 ${r.files.length} 個檔案`
    : "沒有新的檔案";
  const first = r.errors[0];
  return first
    ? `${got}；${r.errors.length} 項失敗（${first.course}：${first.message}）`
    : got;
}

/**
 * A 下載 button: 下載所有資料, 下載教材 or 下載作業. Each may run while the others do; one
 * already running shows 下載中… and is not started twice.
 */
export function DownloadButton({
  input,
  label,
  onMessage,
}: {
  input: TronClassDownloadInput;
  label: string;
  onMessage: (message: string) => void;
}) {
  const key = keyOf(input);
  const busy = useSyncExternalStore(subscribe, () => running.has(key));

  async function start() {
    if (running.has(key)) return;
    running.add(key);
    changed();
    try {
      const r = await window.api.downloadTronClass(input);
      onMessage(r.ok ? downloadMessage(r.value) : r.error);
    } finally {
      running.delete(key);
      changed();
      window.dispatchEvent(new Event(FILES_CHANGED));
    }
  }

  return (
    <Button disabled={busy} onClick={() => void start()}>
      {busy ? "下載中…" : label}
    </Button>
  );
}
