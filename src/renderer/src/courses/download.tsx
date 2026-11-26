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

/** What failed, for the toast; null when everything came in. */
export function downloadError(r: TronClassDownloadResult): string | null {
  const first = r.errors[0];
  if (!first) return null;
  const more = r.errors.length > 1 ? `等 ${r.errors.length} 項` : "";
  return `下載失敗：${first.course}：${first.message}${more}`;
}

/**
 * A 下載 button: 下載所有資料, 下載教材 or 下載作業. Each may run while the others do; one
 * already running shows 下載中… and is not started twice. Only a failure shows a message.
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
      // A 下載 that worked says nothing: the files show in their lists.
      const r = await window.api.downloadTronClass(input);
      const error = r.ok ? downloadError(r.value) : r.error;
      if (error) onMessage(error);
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
