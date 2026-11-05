"use server";

import { appTimeZone } from "@/lib/time";
import { getDb } from "@/server/db/client";
import {
  deleteBlock,
  moveBlock,
  placeBlock,
  setBlockStatus,
  type PlaceResult,
} from "@/server/planner/blocks";
import {
  addStep,
  createItem,
  deleteStep,
  setItemStatus,
  setStepStatus,
  updateItem,
} from "@/server/planner/items";
import {
  blockInput,
  blockStatusInput,
  idInput,
  itemInput,
  itemPatchInput,
  itemStatusInput,
  moveBlockInput,
  stepInput,
  stepStatusInput,
  type ActionResult,
} from "@/server/planner/validation";
import { run, runAction } from "./run";

export async function createItemAction(
  input: unknown,
): Promise<ActionResult<string>> {
  return run(itemInput, input, (v) => createItem(getDb(), v));
}

export async function updateItemAction(
  id: unknown,
  patch: unknown,
): Promise<ActionResult<{ warning?: string }>> {
  return runAction(itemPatchInput, { id, patch }, (v) =>
    updateItem(getDb(), v.id, v.patch),
  );
}

export async function setItemStatusAction(
  id: unknown,
  status: unknown,
): Promise<ActionResult> {
  return runAction(itemStatusInput, { id, status }, (v) =>
    setItemStatus(getDb(), v.id, v.status),
  );
}

export async function addStepAction(
  input: unknown,
): Promise<ActionResult<string>> {
  return run(stepInput, input, (v) => addStep(getDb(), v));
}

export async function setStepStatusAction(
  id: unknown,
  status: unknown,
): Promise<ActionResult> {
  return runAction(stepStatusInput, { id, status }, (v) =>
    setStepStatus(getDb(), v.id, v.status),
  );
}

export async function deleteStepAction(id: unknown): Promise<ActionResult> {
  return runAction(idInput, id, (v) => deleteStep(getDb(), v));
}

export async function placeBlockAction(input: unknown): Promise<PlaceResult> {
  return runAction(blockInput, input, (v) =>
    placeBlock(getDb(), v, appTimeZone()),
  );
}

export async function moveBlockAction(input: unknown): Promise<PlaceResult> {
  return runAction(moveBlockInput, input, (v) =>
    moveBlock(getDb(), v, appTimeZone()),
  );
}

export async function setBlockStatusAction(
  id: unknown,
  status: unknown,
): Promise<ActionResult> {
  return runAction(blockStatusInput, { id, status }, (v) =>
    setBlockStatus(getDb(), v.id, v.status),
  );
}

export async function deleteBlockAction(id: unknown): Promise<ActionResult> {
  return runAction(idInput, id, (v) => deleteBlock(getDb(), v));
}
