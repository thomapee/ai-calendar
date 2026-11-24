import { useCallback, useEffect, useRef, useState } from "react";
import { imageMime, MAX_ATTACHMENTS } from "../../../shared/attachments";

/** A file waiting in the message box. */
export type Pending = {
  id: number;
  file: File;
  /** Where the file is on disk; empty for pasted data (a screenshot), which main saves on send. */
  path: string;
  name: string;
  /** An image the model sees inline. */
  isImage: boolean;
  /** A preview for an image (an object URL), else null. */
  preview: string | null;
};

/**
 * The files attached to the message being written: added by paste, drop or the paper clip, at
 * most 10. `onTooMany` is told when some did not fit.
 */
export function useAttachments(onTooMany: () => void) {
  const [items, setItems] = useState<Pending[]>([]);
  // The list as it now is, so two adds before a render both count (an updater function would
  // make the previews and the warning twice under StrictMode).
  const latest = useRef<Pending[]>([]);
  const commit = (next: Pending[]) => {
    latest.current = next;
    setItems(next);
  };
  const nextId = useRef(1);
  /** Object URLs made for previews, to give back when a chip goes. */
  const urls = useRef(new Map<number, string>());

  const forget = useCallback((id: number) => {
    const url = urls.current.get(id);
    if (url) URL.revokeObjectURL(url);
    urls.current.delete(id);
  }, []);

  useEffect(() => {
    const made = urls.current;
    return () => {
      for (const url of made.values()) URL.revokeObjectURL(url);
      made.clear();
    };
  }, []);

  function add(files: File[]): void {
    const now = latest.current;
    const known = new Set(now.map((p) => p.path).filter(Boolean));
    const fresh: Pending[] = [];
    for (const file of files) {
      const path = window.api.pathForFile(file);
      if (path && known.has(path)) continue;
      known.add(path);
      const name = file.name || "image.png";
      const isImage = imageMime(name) !== null;
      const id = nextId.current++;
      const preview =
        isImage && typeof URL.createObjectURL === "function"
          ? URL.createObjectURL(file)
          : null;
      if (preview) urls.current.set(id, preview);
      fresh.push({ id, file, path, name, isImage, preview });
    }
    const room = MAX_ATTACHMENTS - now.length;
    if (fresh.length > room) onTooMany();
    for (const p of fresh.slice(Math.max(room, 0))) forget(p.id);
    commit([...now, ...fresh.slice(0, Math.max(room, 0))]);
  }

  function remove(ids: number[]): void {
    for (const id of ids) forget(id);
    commit(latest.current.filter((p) => !ids.includes(p.id)));
  }

  return { items, add, remove };
}
