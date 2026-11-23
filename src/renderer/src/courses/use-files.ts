import { useCallback, useEffect, useEffectEvent, useState } from "react";
import type { FileKind, FileListing } from "../../../shared/types";

/**
 * A folder's file list, read when shown, after `reload()`, when an AI run ends, and whenever the window regains focus
 * (the student may have changed the folder in File Explorer meanwhile). A reply that is
 * overtaken by a newer read, or arrives after the list is gone, is ignored.
 */
export function useFiles(
  kind: FileKind,
  id: string,
  onError: (message: string) => void,
) {
  const [listing, setListing] = useState<FileListing | null>(null);
  // Each bump is one more read.
  const [reads, setReads] = useState(0);
  const reload = useCallback(() => setReads((n) => n + 1), []);
  // Reads the latest onError without making a new one restart the effect.
  const reportError = useEffectEvent(onError);

  useEffect(() => {
    let current = true;
    void window.api.listFiles(kind, id).then((r) => {
      if (!current) return;
      if (r.ok) setListing(r.value);
      else reportError(r.error);
    });
    return () => {
      current = false;
    };
  }, [kind, id, reads]);

  useEffect(() => {
    window.addEventListener("focus", reload);
    // The AI may have written files: reload when a run ends. Seeded from the current state, so
    // a list opened mid-run also reloads.
    let running = false;
    let seen = false;
    let alive = true;
    const offAgent = window.api.onAgent((e) => {
      if (e.type !== "view") return;
      seen = true;
      if (running && !e.view.running) reload();
      running = e.view.running;
    });
    void window.api.agentView().then((r) => {
      if (alive && !seen && r.ok) running = r.value.running;
    });
    return () => {
      alive = false;
      window.removeEventListener("focus", reload);
      offAgent();
    };
  }, [reload]);

  return { listing, reload };
}
