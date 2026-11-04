"use server";

// Server actions must be async even though better-sqlite3 is synchronous.
/* eslint-disable @typescript-eslint/require-await */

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
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "輸入無效" };
  }
  const data = write(parsed.data);
  revalidateSetup();
  return { ok: true, data };
}

function removeById(id: unknown, remove: (id: string) => void): ActionResult {
  if (typeof id !== "string" || id === "") {
    return { ok: false, error: "輸入無效" };
  }
  remove(id);
  revalidateSetup();
  return { ok: true, data: undefined };
}

export async function createCourseAction(
  input: unknown,
): Promise<ActionResult<string>> {
  return run(courseInput, input, (v) => createCourse(getDb(), v));
}

export async function deleteCourseAction(id: unknown): Promise<ActionResult> {
  return removeById(id, (v) => deleteCourse(getDb(), v));
}

export async function addSessionAction(
  input: unknown,
): Promise<ActionResult<string>> {
  return run(sessionInput, input, (v) => addSession(getDb(), v));
}

export async function deleteSessionAction(id: unknown): Promise<ActionResult> {
  return removeById(id, (v) => deleteSession(getDb(), v));
}

export async function createCommitmentAction(
  input: unknown,
): Promise<ActionResult<string>> {
  return run(commitmentInput, input, (v) => createCommitment(getDb(), v));
}

export async function deleteCommitmentAction(
  id: unknown,
): Promise<ActionResult> {
  return removeById(id, (v) => deleteCommitment(getDb(), v));
}

export async function updateSettingsAction(
  input: unknown,
): Promise<ActionResult> {
  return run(settingsInput, input, (v) => updateSettings(getDb(), v));
}
