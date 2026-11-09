import { z } from "zod";
import { isoInstant } from "../planner/validation";

const BAD_INPUT = "輸入無效";
const BAD_ID = "編號需為 1–40 個字";

const id = z.string({ error: BAD_ID }).min(1, BAD_ID).max(40, BAD_ID);

export const changeInput = z.discriminatedUnion(
  "op",
  [
    z.object({
      op: z.literal("add"),
      itemId: id,
      // null means no step, as the G0 stub accepted it.
      stepId: id.nullish(),
      start: isoInstant,
      end: isoInstant,
    }),
    z.object({
      op: z.literal("move"),
      blockId: id,
      start: isoInstant,
      end: isoInstant,
    }),
    z.object({ op: z.literal("remove"), blockId: id }),
  ],
  { error: "變更類型不正確" },
);

/** A proposed change set: 1–20 changes and a 1–200 character summary. */
export const changeSetInput = z.object(
  {
    summary: z
      .string({ error: "摘要需為 1–200 個字" })
      .min(1, "摘要需為 1–200 個字")
      .max(200, "摘要需為 1–200 個字"),
    changes: z
      .array(changeInput, { error: BAD_INPUT })
      .min(1, "至少需要 1 項變更")
      .max(20, "一次最多 20 項變更"),
  },
  { error: BAD_INPUT },
);

export type Change = z.infer<typeof changeInput>;
export type ChangeSetInput = z.infer<typeof changeSetInput>;
