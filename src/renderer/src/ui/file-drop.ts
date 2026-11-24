import { useState, type DragEvent } from "react";

/** A drag that carries files (not text or a link). */
const carriesFiles = (e: DragEvent) => e.dataTransfer.types.includes("Files");

/**
 * Lets an element take dropped files. `over` is true while files are dragged over it (not
 * text, and not while passing over its children); `enabled` false ignores drops.
 */
export function useFileDrop(onFiles: (files: File[]) => void, enabled = true) {
  const [over, setOver] = useState(false);
  const handlers = {
    onDragOver: (e: DragEvent) => {
      if (!carriesFiles(e)) return;
      e.preventDefault();
      if (enabled) setOver(true);
    },
    onDragLeave: (e: DragEvent) => {
      if (!e.currentTarget.contains(e.relatedTarget as Node | null))
        setOver(false);
    },
    onDrop: (e: DragEvent) => {
      if (!carriesFiles(e)) return;
      e.preventDefault();
      setOver(false);
      if (enabled) onFiles(Array.from(e.dataTransfer.files));
    },
  };
  return { over, handlers };
}
