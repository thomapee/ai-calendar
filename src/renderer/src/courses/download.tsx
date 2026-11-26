import { useSyncExternalStore } from "react";
import {
  downloadKey,
  type TronClassDownloadInput,
  type TronClassDownloadResult,
} from "../../../shared/tronclass";
import { Button } from "../ui";

/** Sent on `window` when a 下載 ends, so the file lists on screen read their folders again. */
export const FILES_CHANGED = "files-changed";

// The 下載 under way, by button, with its label: 讀取中… until main knows how many files are
// missing, then 下載中 done/total. Kept outside the components, so a run goes on showing on its
// button after the student leaves the course and comes back.
const running = new Map<string, string>();
const listeners = new Set<() => void>();
const changed = () => {
  for (const listener of listeners) listener();
};
// Listened to from the first button on, for good, so a run started before the student left
// the 課程 page still shows how far it is when they come back. (Tests swap `window.api`.)
let listeningTo: Window["api"] | null = null;
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  if (listeningTo !== window.api) {
    listeningTo = window.api;
    window.api.onDownloadProgress(({ key, done, total }) => {
      if (!running.has(key)) return;
      running.set(key, `下載中 ${done}/${total}`);
      changed();
    });
  }
  return () => listeners.delete(listener);
};

/** What failed, for the toast; null when everything came in. */
export function downloadError(r: TronClassDownloadResult): string | null {
  const first = r.errors[0];
  if (!first) return null;
  const more = r.errors.length > 1 ? `等 ${r.errors.length} 項` : "";
  return `下載失敗：${first.course}：${first.message}${more}`;
}

/**
 * A 下載 button: 下載所有資料 or 下載教材. Each may run while the others do; one
 * already running shows how far it is and is not started twice. Only a failure shows a message.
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
  const key = downloadKey(input);
  const busy = useSyncExternalStore(subscribe, () => running.get(key) ?? null);

  async function start() {
    if (running.has(key)) return;
    running.set(key, "讀取中…");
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
    <Button disabled={busy !== null} onClick={() => void start()}>
      {busy ?? label}
    </Button>
  );
}
