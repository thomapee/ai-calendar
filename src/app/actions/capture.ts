"use server";

import { SAVE_FAILED } from "@/lib/messages";
import { appTimeZone } from "@/lib/time";
import {
  captureToDraft,
  confirmItemDraft,
  confirmSplitDraft,
  confirmTimetableDraft,
  removeDraftCard,
  retryDraftCapture,
} from "@/server/ai/capture-drafts";
import type { AiFailure } from "@/server/ai/deepseek";
import { splitItem } from "@/server/ai/split";
import { getDb } from "@/server/db/client";
import { discardDraft, type Draft } from "@/server/planner/drafts";
import {
  captureRequest,
  confirmSplitInput,
  confirmTimetableInput,
  confirmItemsInput,
  idInput,
  removeCardInput,
  type ActionResult,
} from "@/server/planner/validation";
import { runAction, runActionAsync } from "./run";

const PATHS = ["/", "/settings"];

type CaptureOutcome = { ok: true; data: Draft | null } | AiFailure;

/** Failures from `run*` carry no `code`; give them one so the UI can always read it. */
function asAiFailure(
  r: CaptureOutcome | { ok: false; error: string },
): CaptureOutcome {
  if (r.ok || "code" in r) return r;
  return r.error === SAVE_FAILED
    ? { ok: false, code: "unavailable", error: r.error, retryable: true }
    : { ok: false, code: "invalid_input", error: r.error, retryable: false };
}

export async function captureAction(input: unknown): Promise<CaptureOutcome> {
  return asAiFailure(
    await runActionAsync(
      captureRequest,
      input,
      (v) => captureToDraft(getDb(), v, { now: Date.now(), tz: appTimeZone() }),
      PATHS,
    ),
  );
}

export async function retryDraftCaptureAction(
  draftId: unknown,
): Promise<CaptureOutcome> {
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

export async function splitItemAction(
  itemId: unknown,
): Promise<CaptureOutcome> {
  return asAiFailure(
    await runActionAsync(
      idInput,
      itemId,
      (id) => splitItem(getDb(), id, { now: Date.now(), tz: appTimeZone() }),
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
