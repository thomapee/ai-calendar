import type { Db } from "../db/client";
import {
  ackToken,
  currentConflicts,
  getPreview,
  notPending,
  type Conflict,
} from "./previews";
import { previewRows, type PreviewRow } from "./rows";

/** A row of the review panel; `blockId` names the calendar block a move or remove touches. */
export type PreviewRowView = PreviewRow & { blockId?: string };

/** What the review panel and the week grid's ghosts need about one pending preview. */
export type PreviewView = {
  id: string;
  summary: string;
  rows: PreviewRowView[];
  /** Conflicts against the calendar right now, never the ones stored with the preview. */
  conflicts: Conflict[];
  /** `ackToken(conflicts)`: what `applyPreview` accepts for exactly these conflicts. */
  token: string;
};

/**
 * The pending preview `id` ready to review, or the reason it cannot be. Conflicts are
 * recomputed here (the stored ones can be stale) so the student acknowledges what is shown.
 */
export function previewView(
  db: Db,
  id: string,
  tz: string,
  now: number,
): { ok: true; view: PreviewView } | { ok: false; error: string } {
  const preview = getPreview(db, id);
  if (preview?.status !== "pending") {
    return { ok: false, error: notPending(preview?.status) };
  }
  const conflicts = currentConflicts(db, preview, tz, now);
  const rows = previewRows(db, { ...preview, conflicts }, tz).map((row) => {
    const change = preview.changes[row.index];
    return change && change.op !== "add"
      ? { ...row, blockId: change.blockId }
      : row;
  });
  return {
    ok: true,
    view: {
      id: preview.id,
      summary: preview.summary,
      rows,
      conflicts,
      token: ackToken(conflicts),
    },
  };
}
