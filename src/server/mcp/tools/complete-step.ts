import { eq } from "drizzle-orm";
import { z } from "zod";
import { steps } from "../../db/schema";
import { NOT_FOUND_STEP, setStepStatus } from "../../planner/items";
import { ToolError, type Tool } from "../protocol";

const STEP_CLOSED = "這個步驟已經完成或不做了";

const input = z.object({ stepId: z.string({ error: "stepId 需為文字" }) });

export const completeStep: Tool<z.infer<typeof input>> = {
  name: "complete_step",
  description:
    "Mark a step as done. This only records progress; it does not change the calendar.",
  input,
  run(db, { stepId }) {
    const step = db.select().from(steps).where(eq(steps.id, stepId)).get();
    if (!step) throw new ToolError(NOT_FOUND_STEP);
    // Only a todo step can be completed (as in the G0 stub); a dropped one is never revived.
    if (step.status !== "todo") throw new ToolError(STEP_CLOSED);
    // Progress is not a calendar change, so the calendar revision stays put.
    const r = setStepStatus(db, stepId, "done", { bump: false });
    if (!r.ok) throw new ToolError(r.error);
    return { ok: true, stepId };
  },
};
