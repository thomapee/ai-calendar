"use server";

import { z } from "zod";
import { BAD_INPUT } from "@/lib/messages";
import { appTimeZone } from "@/lib/time";
import { getDb } from "@/server/db/client";
import { idInput } from "@/server/planner/validation";
import { applyPreview, cancelPreview } from "@/server/previews/previews";
import { runAction } from "./run";

const applyInput = z.object(
  {
    previewId: z
      .string({ error: BAD_INPUT })
      .min(1, BAD_INPUT)
      .max(40, BAD_INPUT),
    // sha256 hex of the conflicts the student acknowledged; null when none were shown.
    acknowledged: z.string({ error: BAD_INPUT }).max(64, BAD_INPUT).nullable(),
  },
  { error: BAD_INPUT },
);

/** Applies only when `acknowledged` matches the conflicts found now; else replies `needsAck`. */
export async function applyPreviewAction(input: unknown) {
  return runAction(applyInput, input, (v) =>
    applyPreview(getDb(), v, appTimeZone(), Date.now()),
  );
}

export async function cancelPreviewAction(id: unknown) {
  return runAction(idInput, id, (previewId) =>
    cancelPreview(getDb(), previewId, Date.now()),
  );
}
