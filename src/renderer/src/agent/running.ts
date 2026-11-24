import { useSyncExternalStore } from "react";

/**
 * Whether the AI is running. The app and every file list read it from this one store, which
 * listens to the main process while anyone reads it, and asks for the conversation once to
 * start from (an event that arrives first wins).
 */
let running = false;
const readers = new Set<() => void>();
let stop: (() => void) | null = null;

function set(next: boolean) {
  if (next === running) return;
  running = next;
  for (const r of readers) r();
}

function subscribe(reader: () => void) {
  readers.add(reader);
  if (!stop) {
    let seen = false;
    const off = window.api.onAgent((e) => {
      if (e.type !== "view") return;
      seen = true;
      set(e.view.running);
    });
    stop = off;
    void window.api.agentView().then((r) => {
      if (stop === off && !seen && r.ok) set(r.value.running);
    });
  }
  return () => {
    readers.delete(reader);
    if (readers.size > 0) return;
    stop?.();
    stop = null;
    running = false;
  };
}

export const useAiRunning = () =>
  useSyncExternalStore(subscribe, () => running);
