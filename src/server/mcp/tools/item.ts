import { eq } from "drizzle-orm";
import { z } from "zod";
import * as s from "../../db/schema";
import { ToolError, type Tool } from "../protocol";
import { blockViews, blocksOfItem, itemView } from "./item-view";

const input = z.object({ itemId: z.string({ error: "itemId 需為文字" }) });

export const getItem: Tool<z.infer<typeof input>> = {
  name: "get_item",
  description:
    "Return one item with all of its steps and all of its blocks (planned, done, missed, cancelled).",
  input,
  run(db, { itemId }, { tz }) {
    const item = db.select().from(s.items).where(eq(s.items.id, itemId)).get();
    if (!item) throw new ToolError(`找不到項目「${itemId}」`);
    const course =
      item.courseId === null
        ? undefined
        : db
            .select({ id: s.courses.id, name: s.courses.name })
            .from(s.courses)
            .where(eq(s.courses.id, item.courseId))
            .get();
    const blocks = blocksOfItem(db, itemId);
    return {
      ...itemView(
        item,
        course ?? null,
        db.select().from(s.steps).where(eq(s.steps.itemId, itemId)).all(),
        blocks,
        tz,
      ),
      blocks: blockViews(db, blocks, tz),
    };
  },
};
