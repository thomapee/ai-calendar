"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { appTimeZone } from "@/lib/time";
import { getDb } from "@/server/db/client";
import {
  addSource,
  deleteSource,
  refreshSource,
  refreshStaleSources,
  reuploadSource,
  type RefreshSummary,
} from "@/server/ics/sources";
import {
  idInput,
  reuploadInput,
  sourceInput,
  type ActionResult,
} from "@/server/planner/validation";
import { runAction, runActionAsync } from "./run";

const CALENDAR_PATHS = ["/", "/settings"];

export async function addSourceAction(
  input: unknown,
): Promise<ActionResult<{ id: string; summary: RefreshSummary }>> {
  return runActionAsync(
    sourceInput,
    input,
    (v) => addSource(getDb(), v, appTimeZone(), Date.now()),
    CALENDAR_PATHS,
  );
}

export async function refreshSourceAction(
  id: unknown,
): Promise<ActionResult<RefreshSummary>> {
  return runActionAsync(
    idInput,
    id,
    (v) => refreshSource(getDb(), v, appTimeZone(), Date.now()),
    CALENDAR_PATHS,
  );
}

export async function reuploadSourceAction(
  input: unknown,
): Promise<ActionResult<RefreshSummary>> {
  return runAction(
    reuploadInput,
    input,
    (v) => reuploadSource(getDb(), v.id, v.fileText, appTimeZone(), Date.now()),
    CALENDAR_PATHS,
  );
}

export async function deleteSourceAction(id: unknown): Promise<ActionResult> {
  return runAction(
    idInput,
    id,
    (v) => deleteSource(getDb(), v),
    CALENDAR_PATHS,
  );
}

export async function refreshStaleSourcesAction(): Promise<
  ActionResult<{ refreshed: number }>
> {
  // No paths up front: nothing changed when no source refreshed.
  return runActionAsync(
    z.undefined(),
    undefined,
    async () => {
      const refreshed = await refreshStaleSources(
        getDb(),
        appTimeZone(),
        Date.now(),
      );
      if (refreshed > 0) for (const p of CALENDAR_PATHS) revalidatePath(p);
      return { ok: true as const, data: { refreshed } };
    },
    [],
  );
}
