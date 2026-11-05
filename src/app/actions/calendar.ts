"use server";

import { revalidatePath } from "next/cache";
import type { z } from "zod";
import { SAVE_FAILED } from "@/lib/messages";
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
import { runAction } from "./run";

const CALENDAR_PATHS = ["/", "/settings"];

/** Async twin of `runAction`: parses, awaits `write`, revalidates on success, never throws. */
async function runAsync<S extends z.ZodType, T>(
  schema: S,
  raw: unknown,
  write: (input: z.infer<S>) => Promise<ActionResult<T>>,
): Promise<ActionResult<T>> {
  let result: ActionResult<T>;
  try {
    const parsed = schema.safeParse(raw);
    if (!parsed.success) {
      return {
        ok: false,
        error: parsed.error.issues[0]?.message ?? "輸入無效",
      };
    }
    result = await write(parsed.data);
  } catch (error) {
    console.error(error);
    return { ok: false, error: SAVE_FAILED };
  }
  if (result.ok) for (const p of CALENDAR_PATHS) revalidatePath(p);
  return result;
}

export async function addSourceAction(
  input: unknown,
): Promise<ActionResult<{ id: string; summary: RefreshSummary }>> {
  return runAsync(sourceInput, input, (v) =>
    addSource(getDb(), v, appTimeZone(), Date.now()),
  );
}

export async function refreshSourceAction(
  id: unknown,
): Promise<ActionResult<RefreshSummary>> {
  return runAsync(idInput, id, (v) =>
    refreshSource(getDb(), v, appTimeZone(), Date.now()),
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
  try {
    const refreshed = await refreshStaleSources(
      getDb(),
      appTimeZone(),
      Date.now(),
    );
    if (refreshed > 0) for (const p of CALENDAR_PATHS) revalidatePath(p);
    return { ok: true, data: { refreshed } };
  } catch (error) {
    console.error(error);
    return { ok: false, error: SAVE_FAILED };
  }
}
