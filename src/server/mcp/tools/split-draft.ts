import { z } from "zod";
import { createSplitDraft } from "../../ai/split";
import { discardDraft, pendingSplitDraft } from "../../planner/drafts";
import { listInbox, NOT_FOUND_ITEM } from "../../planner/items";
import { ToolError, type Tool } from "../protocol";

const BAD_STEPS = "需要 2–8 個步驟";
const BAD_TITLE = "步驟標題需為 1–80 個字";
const BAD_MINUTES = "步驟時間需為 5–600 分鐘";
const step = z.object({
  title: z.string({ error: BAD_TITLE }).min(1, BAD_TITLE).max(80, BAD_TITLE),
  minutes: z
    .number({ error: BAD_MINUTES })
    .int(BAD_MINUTES)
    .min(5, BAD_MINUTES)
    .max(600, BAD_MINUTES),
});
const input = z.object({
  itemId: z.string({ error: "itemId 需為文字" }),
  steps: z
    .array(step, { error: BAD_STEPS })
    .min(2, BAD_STEPS)
    .max(8, BAD_STEPS),
});

export const splitItemDraft: Tool<z.infer<typeof input>> = {
  name: "split_item_draft",
  description:
    "Propose a split of an open item into 2 to 8 steps (title, 5 to 600 minutes each) for the student to confirm. Nothing changes until the student confirms the draft. A pending split draft for the same item is replaced; the result says so with replaced: true.",
  input,
  run(db, { itemId, steps }, { now }) {
    if (!listInbox(db).some((i) => i.id === itemId))
      throw new ToolError(NOT_FOUND_ITEM);
    return db.transaction((tx) => {
      const older = pendingSplitDraft(tx, itemId);
      if (older) discardDraft(tx, older.id);
      const draft = createSplitDraft(tx, itemId, steps, now);
      return {
        draftId: draft.id,
        status: "pending-confirmation",
        replaced: older !== null,
      };
    });
  },
};
