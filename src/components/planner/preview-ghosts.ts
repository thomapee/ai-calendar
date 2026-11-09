import type { Conflict } from "@/server/previews/previews";
import type { PreviewRowView } from "@/server/previews/view";

type Span = { start: number; end: number };

/** One change of the open preview as the week grid draws it (instants in ms). */
export type PreviewGhost = {
  index: number;
  op: "add" | "move" | "remove";
  title: string;
  /** The block a move or remove touches. */
  blockId?: string;
  from?: Span;
  to?: Span;
  /** Why the change clashes, first one first; empty when it is fine. */
  reasons: string[];
};

const span = (s?: { start: string; end: string }): Span | undefined =>
  s && { start: Date.parse(s.start), end: Date.parse(s.end) };

/** Ghosts for the rows, with the reasons of the conflicts currently shown. */
export function ghostsOf(
  rows: PreviewRowView[],
  conflicts: Conflict[],
): PreviewGhost[] {
  const reasons = new Map(conflicts.map((c) => [c.index, c.reasons]));
  return rows.map((row) => ({
    index: row.index,
    op: row.op,
    title: row.title,
    blockId: row.blockId,
    from: span(row.from),
    to: span(row.to),
    reasons: (reasons.get(row.index) ?? []).map((r) => r.message),
  }));
}
