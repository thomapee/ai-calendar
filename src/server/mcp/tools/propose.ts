import type { z } from "zod";
import {
  createPreview,
  getPreview,
  NOT_FOUND_PREVIEW,
} from "../../previews/previews";
import { previewRows } from "../../previews/rows";
import { changeSetInput } from "../../previews/validation";
import { ToolError, type Tool } from "../protocol";

export const proposeChanges: Tool<z.infer<typeof changeSetInput>> = {
  name: "propose_changes",
  description:
    "Propose calendar changes for the student to review: add work blocks for an item or step (op add: itemId, optional stepId, start, end), move a planned block (op move: blockId, start, end), or remove a planned block (op remove: blockId). Times are ISO-8601 with offset. At most 20 changes per proposal. This never applies anything: the student reviews the proposal in the planner and decides. A new proposal replaces the previous one. The result gives the preview id, the rows as the student will see them, and any conflicts (with classes, commitments, imported events, other planned blocks, the study window or the item deadline). If conflicts is not empty, propose again without them unless a conflict is unavoidable, and then say why.",
  input: changeSetInput,
  run(db, input, { tz, now }) {
    const { previewId, conflicts } = createPreview(db, input, tz, now);
    const preview = getPreview(db, previewId);
    if (!preview) throw new ToolError(NOT_FOUND_PREVIEW);
    return {
      previewId,
      status: "pending",
      conflicts,
      rows: previewRows(db, preview, tz),
    };
  },
};
