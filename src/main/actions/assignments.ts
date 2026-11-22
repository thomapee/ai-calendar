import path from "node:path";
import { z } from "zod";
import { fromMinutes, toMinutes } from "../../shared/calendar";
import {
  assignmentInputSchema,
  assignmentPatchSchema,
  idSchema,
  scheduleInputSchema,
  stepInputSchema,
  stepPatchSchema,
} from "../../shared/schema";
import type { Assignment, CalendarEvent, Data, Step } from "../../shared/types";
import {
  assignmentDir,
  courseDir,
  NO_DISK,
  workspaceRoot,
  type Disk,
} from "../courses";
import type { Changes } from "../store";
import { findCourse, moveOrRefuse, newFolder } from "./courses";
import { ActionError, parse } from "./errors";

const ASSIGNMENTS = "作業";
const LAST_MINUTE = 23 * 60 + 59;
const DEFAULT_STEP_MINUTES = 60;

export function findAssignment(data: Readonly<Data>, id: string): Assignment {
  const a = data.assignments.find((x) => x.id === id);
  if (!a) throw new ActionError("找不到這個作業");
  return a;
}

function findStep(
  data: Readonly<Data>,
  id: string,
): { assignment: Assignment; step: Step } {
  for (const assignment of data.assignments) {
    const step = assignment.steps.find((s) => s.id === id);
    if (step) return { assignment, step };
  }
  throw new ActionError("找不到這個步驟");
}

/**
 * A folder under the course's 作業 folder, numbered when a sibling 作業 or a folder already on
 * disk uses the name.
 */
function assignmentFolder(
  data: Readonly<Data>,
  disk: Disk,
  courseId: string,
  title: string,
  self: Assignment | null,
): string {
  const siblings = data.assignments
    .filter((a) => a.courseId === courseId && a.id !== self?.id)
    .filter((a) => !path.isAbsolute(a.folder))
    .map((a) => path.relative(ASSIGNMENTS, a.folder));
  const course = findCourse(data, courseId);
  const root = workspaceRoot(data, disk.defaultRoot);
  const onDisk = disk.entries(path.join(courseDir(root, course), ASSIGNMENTS));
  const own = self ? path.relative(ASSIGNMENTS, self.folder) : null;
  return path.join(ASSIGNMENTS, newFolder(title, siblings, onDisk, own));
}

function checkTitle(title: string): void {
  if (!title) throw new ActionError("請輸入作業標題");
}

export async function addAssignment(
  store: Changes,
  courseId: string,
  input: { title: string; due?: string | null; description?: string },
  disk: Disk = NO_DISK,
): Promise<string> {
  parse(idSchema, courseId);
  const value = parse(assignmentInputSchema, input);
  findCourse(store.data, courseId);
  const title = value.title.trim();
  checkTitle(title);
  const assignment: Assignment = {
    id: crypto.randomUUID(),
    courseId,
    title,
    due: value.due ?? null,
    description: value.description ?? "",
    status: "未完成",
    folder: assignmentFolder(store.data, disk, courseId, title, null),
    steps: [],
  };
  await store.change(`新增作業：${title}`, (d) => {
    d.assignments.push(assignment);
  });
  return assignment.id;
}

export async function updateAssignment(
  store: Changes,
  id: string,
  patch: Partial<Pick<Assignment, "title" | "due" | "description" | "status">>,
  disk: Disk = NO_DISK,
): Promise<void> {
  parse(idSchema, id);
  const value = parse(assignmentPatchSchema, patch);
  const current = findAssignment(store.data, id);
  const title = value.title === undefined ? current.title : value.title.trim();
  checkTitle(title);
  const renamed = title !== current.title && !path.isAbsolute(current.folder);
  const next: Assignment = {
    ...current,
    ...value,
    title,
    folder: renamed
      ? assignmentFolder(store.data, disk, current.courseId, title, current)
      : current.folder,
  };
  if (next.folder !== current.folder) {
    const root = workspaceRoot(store.data, disk.defaultRoot);
    const course = findCourse(store.data, current.courseId);
    await moveOrRefuse(
      disk,
      assignmentDir(root, course, current),
      assignmentDir(root, course, next),
    );
  }
  const oldPrefix = `${current.title}：`;
  await store.change(`修改作業：${title}`, (d) => {
    d.assignments = d.assignments.map((a) => (a.id === id ? next : a));
    // Step 行程 named 「作業：步驟」 follow the new title.
    for (const e of d.events)
      if (e.assignmentId === id && e.title.startsWith(oldPrefix))
        e.title = `${title}：${e.title.slice(oldPrefix.length)}`;
  });
}

/** Removes a 作業 and the 行程 planned for it; its folder stays on disk. */
export async function deleteAssignment(
  store: Changes,
  id: string,
): Promise<void> {
  parse(idSchema, id);
  const current = findAssignment(store.data, id);
  await store.change(`刪除作業：${current.title}`, (d) => {
    d.assignments = d.assignments.filter((a) => a.id !== id);
    d.events = d.events.filter((e) => e.assignmentId !== id);
  });
}

function checkStepTitle(title: string): void {
  if (!title) throw new ActionError("請輸入步驟名稱");
}

export async function addStep(
  store: Changes,
  assignmentId: string,
  input: { title: string; minutes?: number | null },
): Promise<string> {
  parse(idSchema, assignmentId);
  const value = parse(stepInputSchema, input);
  findAssignment(store.data, assignmentId);
  const title = value.title.trim();
  checkStepTitle(title);
  const step: Step = {
    id: crypto.randomUUID(),
    title,
    minutes: value.minutes ?? null,
    done: false,
  };
  await store.change(`新增步驟：${title}`, (d) => {
    d.assignments.find((a) => a.id === assignmentId)!.steps.push(step);
  });
  return step.id;
}

/** Adds 1 to 30 步驟 to a 作業 as one undo entry; returns their ids in order. */
export async function addSteps(
  store: Changes,
  assignmentId: string,
  inputs: { title: string; minutes?: number | null }[],
): Promise<string[]> {
  parse(idSchema, assignmentId);
  const values = parse(z.array(stepInputSchema).min(1).max(30), inputs);
  const assignment = findAssignment(store.data, assignmentId);
  const steps: Step[] = values.map((v) => {
    const title = v.title.trim();
    checkStepTitle(title);
    return {
      id: crypto.randomUUID(),
      title,
      minutes: v.minutes ?? null,
      done: false,
    };
  });
  const label =
    steps.length === 1
      ? `新增步驟：${steps[0]!.title}`
      : `新增 ${steps.length} 個步驟：${assignment.title}`;
  await store.change(label, (d) => {
    d.assignments.find((a) => a.id === assignmentId)!.steps.push(...steps);
  });
  return steps.map((s) => s.id);
}

export async function updateStep(
  store: Changes,
  id: string,
  patch: Partial<Pick<Step, "title" | "minutes" | "done">>,
): Promise<void> {
  parse(idSchema, id);
  const value = parse(stepPatchSchema, patch);
  const { assignment, step } = findStep(store.data, id);
  const title = value.title === undefined ? step.title : value.title.trim();
  checkStepTitle(title);
  const next: Step = { ...step, ...value, title };
  await store.change(`修改步驟：${title}`, (d) => {
    const a = d.assignments.find((x) => x.id === assignment.id)!;
    a.steps = a.steps.map((s) => (s.id === id ? next : s));
  });
}

/** Removes a 步驟 and the 行程 planned for it. */
export async function deleteStep(store: Changes, id: string): Promise<void> {
  parse(idSchema, id);
  const { assignment, step } = findStep(store.data, id);
  await store.change(`刪除步驟：${step.title}`, (d) => {
    const a = d.assignments.find((x) => x.id === assignment.id)!;
    a.steps = a.steps.filter((s) => s.id !== id);
    d.events = d.events.filter((e) => e.stepId !== id);
  });
}

/**
 * Plans a 步驟 on the week: a one-off 行程 as long as its estimate (1 hour without one), cut at
 * 23:59.
 */
export async function scheduleStep(
  store: Changes,
  id: string,
  input: { date: string; start: string },
): Promise<string> {
  parse(idSchema, id);
  const value = parse(scheduleInputSchema, input);
  const { assignment, step } = findStep(store.data, id);
  const startMin = toMinutes(value.start);
  const endMin = Math.min(
    startMin + (step.minutes ?? DEFAULT_STEP_MINUTES),
    LAST_MINUTE,
  );
  if (endMin <= startMin) throw new ActionError("結束時間要晚於開始時間");
  const event: CalendarEvent = {
    id: crypto.randomUUID(),
    title: `${assignment.title}：${step.title}`,
    categoryId: null,
    notes: "",
    date: value.date,
    start: value.start,
    end: fromMinutes(endMin),
    repeat: null,
    courseId: assignment.courseId,
    assignmentId: assignment.id,
    stepId: step.id,
  };
  await store.change(`安排步驟：${step.title}`, (d) => {
    d.events.push(event);
  });
  return event.id;
}
