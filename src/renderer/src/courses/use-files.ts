import { useCallback, useEffect, useState } from "react";
import type { FileKind, FileListing } from "../../../shared/types";

/**
 * A folder's file list, read when shown, after `reload()`, when an AI run ends, and whenever the window regains
 * focus (the student may have changed the folder in File Explorer meanwhile).
 */
export function useFiles(
  kind: FileKind,
  id: string,
  onError: (message: string) => void,
) {
  const [listing, setListing] = useState<FileListing | null>(null);

  const reload = useCallback(async () => {
    const r = await window.api.listFiles(kind, id);
    if (r.ok) setListing(r.value);
    else onError(r.error);
  }, [kind, id, onError]);

  useEffect(() => {
    let alive = true;
    void window.api.listFiles(kind, id).then((r) => {
      if (!alive) return;
      if (r.ok) setListing(r.value);
      else onError(r.error);
    });
    const onFocus = () => void reload();
    window.addEventListener("focus", onFocus);
    // The AI may have written files: reload when a run ends.
    let running = false;
    const offAgent = window.api.onAgent((e) => {
      if (e.type !== "view") return;
      if (running && !e.view.running) void reload();
      running = e.view.running;
    });
    return () => {
      alive = false;
      window.removeEventListener("focus", onFocus);
      offAgent();
    };
  }, [kind, id, reload, onError]);

  return { listing, reload };
}
