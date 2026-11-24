import { useCallback, useEffect, useEffectEvent, useState } from "react";
import type { FileKind, FileListing } from "../../../shared/types";
import { useAiRunning } from "../agent";

/**
 * A folder's file list, read when shown, after `reload()`, when an AI run ends (it may have
 * written files) and whenever the window regains focus (the student may have changed the
 * folder in File Explorer meanwhile). A reply that is overtaken by a newer read, or arrives
 * after the list is gone, is ignored.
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

  // A list opened mid-run also reads again when the run ends.
  const running = useAiRunning();
  const [wasRunning, setWasRunning] = useState(running);
  if (running !== wasRunning) {
    setWasRunning(running);
    if (!running) reload();
  }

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
    return () => window.removeEventListener("focus", reload);
  }, [reload]);

  return { listing, reload };
}
