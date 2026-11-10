import { z } from "zod";
import { duplicateOf, type DraftItemCard } from "../../ai/capture-drafts";
import { createDraft } from "../../planner/drafts";
import { ESTIMATE_MAX_MINUTES } from "../../planner/validation";
import { parseIso } from "../iso";
import type { Tool } from "../protocol";
import { courseQuery, namedCourse } from "./course";

const input = z.object({
  kind: z.enum(["assignment", "exam", "other"], {
    error: "kind 需為 assignment、exam 或 other",
  }),
  title: z
    .string({ error: "標題需為 1–120 個字" })
    .min(1, "標題需為 1–120 個字")
    .max(120, "標題需為 1–120 個字"),
  course: z.string({ error: "course 需為文字" }).optional(),
  due: z.string({ error: "due 需為文字" }).optional(),
  estimateMin: z
    .number({ error: "預估時間需為 5–6000 分鐘" })
    .int("預估時間需為 5–6000 分鐘")
    .min(5, "預估時間需為 5–6000 分鐘")
    .max(ESTIMATE_MAX_MINUTES, "預估時間需為 5–6000 分鐘")
    .optional(),
  notes: z
    .string({ error: "備註最多 2000 字" })
    .max(2000, "備註最多 2000 字")
    .optional(),
});

export const createItemDraft: Tool<z.infer<typeof input>> = {
  name: "create_item_draft",
  description:
    "Create a new item card (assignment, exam or other) for the student to confirm. Nothing is saved to the planner until the student confirms the draft. Optional: course (id, code or name; part of a name works when only one course matches), due (ISO-8601 time with offset), estimateMin (5 to 6000), notes.",
  input,
  run(db, { kind, title, course, due, estimateMin, notes }, { tz, now }) {
    const q = courseQuery(course);
    const match = q === undefined ? undefined : namedCourse(db, q);
    const dueIso =
      due === undefined ? null : new Date(parseIso(due)).toISOString();
    const card: DraftItemCard = {
      kind,
      title,
      courseId: match?.id ?? null,
      courseName: match?.name ?? null,
      due: dueIso,
      needsConfirm: dueIso !== null,
      notes: notes ?? null,
      cancelsClass: false,
      skipSessionId: null,
      duplicate: null,
      estimateMinutes: estimateMin ?? null,
    };
    card.duplicate = duplicateOf(db, card, tz);
    const draft = createDraft(
      db,
      { kind: "item", payload: { items: [card] }, source: { agent: true } },
      now,
    );
    return { draftId: draft.id, status: "pending-confirmation" };
  },
};
