"use server";

import { appTimeZone, todayIn } from "@/lib/time";
import { getDb } from "@/server/db/client";
import {
  closeCheckin,
  rescheduleAllOverdue,
  resolveOverdue,
} from "@/server/planner/checkin";
import {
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

export async function closeCheckinAction(): Promise<ActionResult> {
  return run(noInput, undefined, () => {
    const now = Date.now();
    closeCheckin(getDb(), todayIn(appTimeZone(), now), now);
  });
}
