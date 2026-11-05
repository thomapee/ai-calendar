"use server";

import { appTimeZone } from "@/lib/time";
import {
  confirmItemDraft,
  confirmSplitDraft,
  confirmTimetableDraft,
  removeDraftCard,
  retryDraftCapture,
} from "@/server/ai/capture-drafts";
import { asAiFailure, type AiOutcome } from "@/server/ai/outcome";
import { getDb } from "@/server/db/client";
import { discardDraft, type Draft } from "@/server/planner/drafts";
import {
  confirmSplitInput,
  confirmTimetableInput,
  confirmItemsInput,
  idInput,
  removeCardInput,
  type ActionResult,
} from "@/server/planner/validation";
import { runAction, runActionAsync } from "./run";

const PATHS = ["/", "/settings"];

// Capture and split run as Route Handlers (src/app/api), off the action queue.

export async function retryDraftCaptureAction(
  draftId: unknown,
): Promise<AiOutcome<Draft | null>> {
  return asAiFailure(
    await runActionAsync(
      idInput,
      draftId,
      (id) =>
        retryDraftCapture(getDb(), id, { now: Date.now(), tz: appTimeZone() }),
      PATHS,
    ),
  );
}

export async function confirmSplitDraftAction(
  input: unknown,
): Promise<ActionResult<number>> {
  return runAction(
    confirmSplitInput,
    input,
    (v) => confirmSplitDraft(getDb(), v),
    PATHS,
  );
}

export async function confirmItemDraftAction(
  input: unknown,
): Promise<ActionResult<number>> {
  return runAction(
    confirmItemsInput,
    input,
    (v) => confirmItemDraft(getDb(), v),
    PATHS,
  );
}

export async function confirmTimetableDraftAction(
  input: unknown,
): Promise<ActionResult<{ courses: number; sessions: number }>> {
  return runAction(
    confirmTimetableInput,
    input,
    (v) => confirmTimetableDraft(getDb(), v),
    PATHS,
  );
}

export async function removeDraftCardAction(
  draftId: unknown,
  index: unknown,
): Promise<ActionResult> {
  return runAction(
    removeCardInput,
    { draftId, index },
    (v) => removeDraftCard(getDb(), v.draftId, v.index),
    PATHS,
  );
}

export async function discardDraftAction(
  draftId: unknown,
): Promise<ActionResult> {
  return runAction(idInput, draftId, (id) => discardDraft(getDb(), id), PATHS);
}
