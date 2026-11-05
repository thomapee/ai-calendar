"use server";

import { getDb } from "@/server/db/client";
import {
  closeCheckin,
  rescheduleAllOverdue,
  resolveOverdue,
} from "@/server/planner/checkin";
import {
  closeCheckinInput,
  noInput,
  resolveOverdueInput,
  type ActionResult,
} from "@/server/planner/validation";
import { run, runAction } from "./run";

export async function resolveOverdueAction(
  blockId: unknown,
  action: unknown,
): Promise<ActionResult> {
  return runAction(resolveOverdueInput, { blockId, action }, (v) =>
    resolveOverdue(getDb(), v.blockId, v.action, Date.now()),
  );
}

export async function rescheduleAllOverdueAction(): Promise<
  ActionResult<number>
> {
  return run(noInput, undefined, () =>
    rescheduleAllOverdue(getDb(), Date.now()),
  );
}

export async function closeCheckinAction(
  input: unknown,
): Promise<ActionResult> {
  return run(closeCheckinInput, input, (v) =>
    closeCheckin(getDb(), v.today, Date.now(), v.blockIds),
  );
}
