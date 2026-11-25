import path from "node:path";
import { z } from "zod";
import {
  DEFAULT_STEP_MINUTES,
  fromMinutes,
  LAST_MINUTE,
  toMinutes,
} from "../../shared/calendar";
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
  folderName,
  NO_DISK,
  workspaceRoot,
  type Disk,
} from "../courses";
import type { Changes } from "../store";
import { findCourse, moveThen, newFolder } from "./courses";
import { ActionError, parse } from "./errors";

const CHANGED = "資料剛剛有變動，請再試一次";

const ASSIGNMENTS = "作業";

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
 * disk uses the name. With `reuse`, a folder on disk of exactly that name that no 作業 uses is
 * taken as it is (a 作業 brought back gets the folder it left).
 */
export function assignmentFolder(
  data: Readonly<Data>,
  disk: Disk,
  courseId: string,
  title: string,
  self: Assignment | null,
  reuse = false,
): string {
  const siblings = data.assignments
    .filter((a) => a.courseId === courseId && a.id !== self?.id)
    .filter((a) => !path.isAbsolute(a.folder))
    .map((a) => path.relative(ASSIGNMENTS, a.folder));
  const course = findCourse(data, courseId);
  const root = workspaceRoot(data, disk.defaultRoot);
  const onDisk = disk.entries(path.join(courseDir(root, course), ASSIGNMENTS));
  const own = self
    ? path.relative(ASSIGNMENTS, self.folder)
    : reuse
      ? folderName(title)
      : null;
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
  const title = value.title.trim();
  checkTitle(title);
  return store.change(`新增作業：${title}`, (d) => {
    findCourse(d, courseId);
    const assignment: Assignment = {
      id: crypto.randomUUID(),
      courseId,
      title,
      due: value.due ?? null,
      description: value.description ?? "",
      status: "未完成",
      folder: assignmentFolder(d, disk, courseId, title, null),
      steps: [],
    };
    d.assignments.push(assignment);
    return assignment.id;
  });
}

export async function updateAssignment(
  store: Changes,
  id: string,
  patch: Partial<Pick<Assignment, "title" | "due" | "description" | "status">>,
  disk: Disk = NO_DISK,
): Promise<void> {
  parse(idSchema, id);
  const value = parse(assignmentPatchSchema, patch);
  // The folder move is planned from the data as it is now, and checked again on the data the
  // change gets; the title and everything else are computed there.
  const current = findAssignment(store.data, id);
  const newTitle = (a: Assignment) =>
    value.title === undefined ? a.title : value.title.trim();
  const planned = newTitle(current);
  checkTitle(planned);
  const renamed = planned !== current.title && !path.isAbsolute(current.folder);
  const folder = renamed
    ? assignmentFolder(store.data, disk, current.courseId, planned, current)
    : current.folder;

  const commit = () =>
    store.change(
      (title: string) => `修改作業：${title}`,
      (d) => {
        const a = findAssignment(d, id);
        if (folder !== current.folder && a.folder !== current.folder)
          throw new ActionError(CHANGED);
        const title = newTitle(a);
        checkTitle(title);
        const before = a.title;
        Object.assign(a, value, { title });
        if (folder !== current.folder) a.folder = folder;
        // Step 行程 named 「作業：步驟」 follow the new title.
        const oldPrefix = `${before}：`;
        for (const e of d.events)
          if (e.assignmentId === id && e.title.startsWith(oldPrefix))
            e.title = `${title}：${e.title.slice(oldPrefix.length)}`;
        return title;
      },
    );
  if (folder === current.folder) return commit().then(() => undefined);
  const root = workspaceRoot(store.data, disk.defaultRoot);
  const course = findCourse(store.data, current.courseId);
  return moveThen(
    disk,
    assignmentDir(root, course, current),
    assignmentDir(root, course, { ...current, folder }),
    commit,
  ).then(() => undefined);
}

/** Removes a 作業 and the 行程 planned for it; its folder stays on disk. */
export async function deleteAssignment(
  store: Changes,
  id: string,
): Promise<void> {
  parse(idSchema, id);
  await store.change(
    (title: string) => `刪除作業：${title}`,
    (d) => {
      const a = findAssignment(d, id);
      d.assignments = d.assignments.filter((x) => x.id !== id);
      d.events = d.events.filter((e) => e.assignmentId !== id);
      return a.title;
    },
  );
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
  const title = value.title.trim();
  checkStepTitle(title);
  return store.change(`新增步驟：${title}`, (d) => {
    const step: Step = {
      id: crypto.randomUUID(),
      title,
      minutes: value.minutes ?? null,
      done: false,
    };
    findAssignment(d, assignmentId).steps.push(step);
    return step.id;
  });
}

/** Adds 1 to 30 步驟 to a 作業 as one undo entry; returns their ids in order. */
export async function addSteps(
  store: Changes,
  assignmentId: string,
  inputs: { title: string; minutes?: number | null }[],
): Promise<string[]> {
  parse(idSchema, assignmentId);
  const values = parse(z.array(stepInputSchema).min(1).max(30), inputs);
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
  await store.change(
    (assignmentTitle: string) =>
      steps.length === 1
        ? `新增步驟：${steps[0]!.title}`
        : `新增 ${steps.length} 個步驟：${assignmentTitle}`,
    (d) => {
      const a = findAssignment(d, assignmentId);
      a.steps.push(...steps);
      return a.title;
    },
  );
  return steps.map((s) => s.id);
}

export async function updateStep(
  store: Changes,
  id: string,
  patch: Partial<Pick<Step, "title" | "minutes" | "done">>,
): Promise<void> {
  parse(idSchema, id);
  const value = parse(stepPatchSchema, patch);
  await store.change(
    (title: string) => `修改步驟：${title}`,
    (d) => {
      const { assignment, step } = findStep(d, id);
      const title = value.title === undefined ? step.title : value.title.trim();
      checkStepTitle(title);
      const oldEvent = `${assignment.title}：${step.title}`;
      Object.assign(step, value, { title });
      // 行程 planned from this step, still named 「作業：步驟」, follow the new name.
      for (const e of d.events)
        if (e.stepId === id && e.title === oldEvent)
          e.title = `${assignment.title}：${title}`;
      return title;
    },
  );
}

/** Removes a 步驟 and the 行程 planned for it. */
export async function deleteStep(store: Changes, id: string): Promise<void> {
  parse(idSchema, id);
  await store.change(
    (title: string) => `刪除步驟：${title}`,
    (d) => {
      const { assignment, step } = findStep(d, id);
      assignment.steps = assignment.steps.filter((s) => s.id !== id);
      d.events = d.events.filter((e) => e.stepId !== id);
      return step.title;
    },
  );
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
  const startMin = toMinutes(value.start);
  const done = await store.change(
    (r: { stepTitle: string }) => `安排步驟：${r.stepTitle}`,
    (d) => {
      const { assignment, step } = findStep(d, id);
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
      d.events.push(event);
      return { id: event.id, stepTitle: step.title };
    },
  );
  return done.id;
}
