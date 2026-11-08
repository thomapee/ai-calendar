import { TZDate } from "@date-fns/tz";
import { eq } from "drizzle-orm";
import { formatDue, utcMsToLocal } from "@/lib/time";
import type { Db } from "../db/client";
import { blocks } from "../db/schema";
import { titleOf, type ConflictReason, type Preview } from "./previews";

export const OP_LABEL = { add: "新增", move: "移動", remove: "刪除" } as const;

type IsoSpan = { start: string; end: string };

/** One change as the panel and the agent's preview card show it. */
export type PreviewRow = {
  index: number;
  op: "add" | "move" | "remove";
  title: string;
  fromText?: string;
  toText?: string;
  from?: IsoSpan;
  to?: IsoSpan;
  reasons: ConflictReason[];
};

const BLOCK_GONE_TITLE = "已不存在的時段";
const ITEM_GONE_TITLE = "已不存在的項目";

/** "11/14（六）09:30–10:30" plus the ISO-with-offset instants. */
function span(start: number, end: number, tz: string) {
  return {
    text: `${formatDue(start, tz)}–${utcMsToLocal(end, tz).time}`,
    iso: {
      start: new TZDate(start, tz).toISOString(),
      end: new TZDate(end, tz).toISOString(),
    },
  };
}

/** Rows of a stored preview, with the reasons stored for each change. */
export function previewRows(
  db: Db,
  preview: Preview,
  tz: string,
): PreviewRow[] {
  const reasons = new Map(preview.conflicts.map((c) => [c.index, c.reasons]));
  return preview.changes.map((c, index) => {
    const row: PreviewRow = {
      index,
      op: c.op,
      title: BLOCK_GONE_TITLE,
      reasons: reasons.get(index) ?? [],
    };
    if (c.op === "add") {
      row.title = titleOf(db, c.itemId, c.stepId ?? null) ?? ITEM_GONE_TITLE;
    } else {
      const block = db
        .select()
        .from(blocks)
        .where(eq(blocks.id, c.blockId))
        .get();
      if (block) {
        row.title = titleOf(db, block.itemId, block.stepId) ?? ITEM_GONE_TITLE;
        const from = span(Date.parse(block.start), Date.parse(block.end), tz);
        row.fromText = from.text;
        row.from = from.iso;
      }
    }
    if (c.op !== "remove") {
      const to = span(Date.parse(c.start), Date.parse(c.end), tz);
      row.toText = to.text;
      row.to = to.iso;
    }
    return row;
  });
}
