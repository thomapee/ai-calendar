"use server";

import type { z } from "zod";
import { run, runAction } from "./run";
import { getDb } from "@/server/db/client";
import {
  addClassSkip,
  addSession,
  createCommitment,
  createCourse,
  deleteCommitment,
  deleteCourse,
  deleteSession,
  removeClassSkip,
} from "@/server/planner/courses";
import { updateSettings } from "@/server/planner/settings";
import {
  classSkipInput,
  commitmentInput,
  courseInput,
  idInput,
  sessionInput,
  settingsInput,
  type ActionResult,
} from "@/server/planner/validation";

const SETUP_PATHS = ["/", "/settings"];

const save = <S extends z.ZodType, T>(
  schema: S,
  raw: unknown,
  write: (input: z.infer<S>) => T,
) => run(schema, raw, write, SETUP_PATHS);

export async function createCourseAction(
  input: unknown,
): Promise<ActionResult<string>> {
  return save(courseInput, input, (v) => createCourse(getDb(), v));
}

export async function deleteCourseAction(id: unknown): Promise<ActionResult> {
  return save(idInput, id, (v) => deleteCourse(getDb(), v));
}

export async function addSessionAction(
  input: unknown,
): Promise<ActionResult<string>> {
  return save(sessionInput, input, (v) => addSession(getDb(), v));
}

export async function deleteSessionAction(id: unknown): Promise<ActionResult> {
  return save(idInput, id, (v) => deleteSession(getDb(), v));
}

export async function addClassSkipAction(
  input: unknown,
): Promise<ActionResult> {
  return runAction(
    classSkipInput,
    input,
    (v) => addClassSkip(getDb(), v.sessionId, v.date),
    SETUP_PATHS,
  );
}

export async function removeClassSkipAction(
  input: unknown,
): Promise<ActionResult> {
  return runAction(
    classSkipInput,
    input,
    (v) => removeClassSkip(getDb(), v.sessionId, v.date),
    SETUP_PATHS,
  );
}

export async function createCommitmentAction(
  input: unknown,
): Promise<ActionResult<string>> {
  return save(commitmentInput, input, (v) => createCommitment(getDb(), v));
}

export async function deleteCommitmentAction(
  id: unknown,
): Promise<ActionResult> {
  return save(idInput, id, (v) => deleteCommitment(getDb(), v));
}

export async function updateSettingsAction(
  input: unknown,
): Promise<ActionResult> {
  return save(settingsInput, input, (v) => updateSettings(getDb(), v));
}
