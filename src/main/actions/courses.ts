import path from "node:path";
import {
  classTimeInputSchema,
  courseInputSchema,
  coursePatchSchema,
  idSchema,
} from "../../shared/schema";
import type { CalendarEvent, Course, Data } from "../../shared/types";
import {
  courseDir,
  folderName,
  NO_DISK,
  uniqueName,
  workspaceRoot,
  type Disk,
} from "../courses";
import { DEFAULT_COLORS, type Changes } from "../store";
import { ActionError, parse } from "./errors";

const BUSY = "資料夾裡有檔案正在使用，請先關閉再改名";

/**
 * The folder for a new or renamed 課程 or 作業: its cleaned name, numbered when a sibling or a
 * folder already on disk uses it. Absolute (relinked) siblings take no name here, and `own`
 * (the folder being renamed) does not count as taken.
 */
export function newFolder(
  name: string,
  siblings: readonly string[],
  onDisk: readonly string[],
  own: string | null = null,
): string {
  const mine = own?.toLowerCase();
  return uniqueName(folderName(name), [
    ...siblings.filter((f) => !path.isAbsolute(f)),
    ...onDisk.filter((f) => f.toLowerCase() !== mine),
  ]);
}

/** Renames a folder on disk before the data changes, so a refusal changes nothing. */
export async function moveOrRefuse(
  disk: Disk,
  from: string,
  to: string,
): Promise<void> {
  try {
    await disk.move(from, to);
  } catch {
    throw new ActionError(BUSY);
  }
}

export function findCourse(data: Readonly<Data>, id: string): Course {
  const c = data.courses.find((x) => x.id === id);
  if (!c) throw new ActionError("找不到這個課程");
  return c;
}

function checkName(
  data: Readonly<Data>,
  name: string,
  selfId: string | null,
): void {
  if (!name) throw new ActionError("請輸入課程名稱");
  if (data.courses.some((c) => c.name === name && c.id !== selfId))
    throw new ActionError("已有同名課程");
}

/** The first palette color no course uses, cycling once all are taken. */
function nextColor(data: Readonly<Data>): string {
  const used = new Set(data.courses.map((c) => c.color));
  return (
    DEFAULT_COLORS.find((c) => !used.has(c)) ??
    DEFAULT_COLORS[data.courses.length % DEFAULT_COLORS.length]!
  );
}

export async function addCourse(
  store: Changes,
  input: { name: string; color?: string },
  disk: Disk = NO_DISK,
): Promise<string> {
  const value = parse(courseInputSchema, input);
  const name = value.name.trim();
  checkName(store.data, name, null);
  const root = workspaceRoot(store.data, disk.defaultRoot);
  const course: Course = {
    id: crypto.randomUUID(),
    name,
    color: value.color ?? nextColor(store.data),
    folder: newFolder(
      name,
      store.data.courses.map((c) => c.folder),
      disk.entries(root),
    ),
  };
  await store.change(`新增課程：${name}`, (d) => {
    d.courses.push(course);
  });
  return course.id;
}

export async function updateCourse(
  store: Changes,
  id: string,
  patch: Partial<{ name: string; color: string }>,
  disk: Disk = NO_DISK,
): Promise<void> {
  parse(idSchema, id);
  const value = parse(coursePatchSchema, patch);
  const current = findCourse(store.data, id);
  const name = value.name === undefined ? current.name : value.name.trim();
  checkName(store.data, name, id);
  const renamed = name !== current.name && !path.isAbsolute(current.folder);
  const root = workspaceRoot(store.data, disk.defaultRoot);
  const next: Course = {
    ...current,
    name,
    color: value.color ?? current.color,
    folder: renamed
      ? newFolder(
          name,
          store.data.courses.filter((c) => c.id !== id).map((c) => c.folder),
          disk.entries(root),
          current.folder,
        )
      : current.folder,
  };
  if (next.folder !== current.folder)
    await moveOrRefuse(disk, courseDir(root, current), courseDir(root, next));
  await store.change(`修改課程：${name}`, (d) => {
    d.courses = d.courses.map((c) => (c.id === id ? next : c));
    // Class 行程 still named after the course follow the new name.
    for (const e of d.events)
      if (e.courseId === id && e.stepId === null && e.title === current.name)
        e.title = name;
  });
}

/** Removes a 課程 with its 作業 and every 行程 linked to it; its folder stays on disk. */
export async function deleteCourse(store: Changes, id: string): Promise<void> {
  parse(idSchema, id);
  const current = findCourse(store.data, id);
  await store.change(`刪除課程：${current.name}`, (d) => {
    d.courses = d.courses.filter((c) => c.id !== id);
    d.assignments = d.assignments.filter((a) => a.courseId !== id);
    d.events = d.events.filter((e) => e.courseId !== id);
  });
}

/** A weekly class 行程 for a 課程, starting on `date`, with no end date. */
export async function addClassTime(
  store: Changes,
  courseId: string,
  input: { date: string; start: string; end: string },
): Promise<string> {
  parse(idSchema, courseId);
  const value = parse(classTimeInputSchema, input);
  const course = findCourse(store.data, courseId);
  if (value.end <= value.start) throw new ActionError("結束時間要晚於開始時間");
  const category = store.data.categories.find((c) => c.name === "課程");
  const event: CalendarEvent = {
    id: crypto.randomUUID(),
    title: course.name,
    categoryId: category?.id ?? null,
    notes: "",
    ...value,
    repeat: { until: null, skip: [] },
    courseId,
    assignmentId: null,
    stepId: null,
  };
  await store.change(`新增上課時間：${course.name}`, (d) => {
    d.events.push(event);
  });
  return event.id;
}
