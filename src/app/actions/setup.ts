"use server";

import { revalidatePath } from "next/cache";
import type { z } from "zod";
import { getDb } from "@/server/db/client";
import {
  addSession,
  createCommitment,
  createCourse,
  deleteCommitment,
  deleteCourse,
  deleteSession,
} from "@/server/planner/courses";
import { updateSettings } from "@/server/planner/settings";
import {
  commitmentInput,
  courseInput,
  idInput,
  sessionInput,
  settingsInput,
  type ActionResult,
} from "@/server/planner/validation";

function revalidateSetup(): void {
  revalidatePath("/");
  revalidatePath("/settings");
}

function run<S extends z.ZodType, T>(
  schema: S,
  raw: unknown,
  write: (input: z.infer<S>) => T,
): ActionResult<T> {
  let data: T;
  try {
    const parsed = schema.safeParse(raw);
    if (!parsed.success) {
      return {
        ok: false,
        error: parsed.error.issues[0]?.message ?? "輸入無效",
      };
    }
    data = write(parsed.data);
  } catch (error) {
    console.error(error);
    return { ok: false, error: "儲存失敗，請重新整理後再試" };
  }
  revalidateSetup();
  return { ok: true, data };
}

export async function createCourseAction(
  input: unknown,
): Promise<ActionResult<string>> {
  return run(courseInput, input, (v) => createCourse(getDb(), v));
}

export async function deleteCourseAction(id: unknown): Promise<ActionResult> {
  return run(idInput, id, (v) => deleteCourse(getDb(), v));
}

export async function addSessionAction(
  input: unknown,
): Promise<ActionResult<string>> {
  return run(sessionInput, input, (v) => addSession(getDb(), v));
}

export async function deleteSessionAction(id: unknown): Promise<ActionResult> {
  return run(idInput, id, (v) => deleteSession(getDb(), v));
}

export async function createCommitmentAction(
  input: unknown,
): Promise<ActionResult<string>> {
  return run(commitmentInput, input, (v) => createCommitment(getDb(), v));
}

export async function deleteCommitmentAction(
  id: unknown,
): Promise<ActionResult> {
  return run(idInput, id, (v) => deleteCommitment(getDb(), v));
}

export async function updateSettingsAction(
  input: unknown,
): Promise<ActionResult> {
  return run(settingsInput, input, (v) => updateSettings(getDb(), v));
}
