import { z } from "zod";
import { setStepStatus } from "../../planner/items";
import { ToolError, type Tool } from "../protocol";

const input = z.object({ stepId: z.string({ error: "stepId 需為文字" }) });

export const completeStep: Tool<z.infer<typeof input>> = {
  name: "complete_step",
  description:
    "Mark a step as done. This only records progress; it does not change the calendar.",
  input,
  run(db, { stepId }) {
    // Progress is not a calendar change, so the calendar revision stays put.
    const r = setStepStatus(db, stepId, "done", { bump: false });
    if (!r.ok) throw new ToolError(r.error);
    return { ok: true, stepId };
  },
};
