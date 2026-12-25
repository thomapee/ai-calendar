import path from "node:path";
import { semesterOf } from "../../shared/calendar";
import {
  classTimeInputSchema,
  courseInputSchema,
  coursePatchSchema,
  idSchema,
} from "../../shared/schema";
import type { CalendarEvent, Course, Data } from "../../shared/types";
import {
  folderName,
  FolderTaken,
  moveFoldersFirst,
  NO_DISK,
  uniqueName,
  workspaceRoot,
  type Disk,
} from "../courses";
import type { BeforeSave, Changes } from "../store";
import { ActionError, BAD_INPUT, parse, parseIds } from "./errors";

const BUSY = "資料夾裡有檔案正在使用，請先關閉再試";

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

/**
 * Before each save, renames the folders it renames: a folder in use refuses the save, so the
 * data and the disk keep agreeing.
 */
export function folderGuard(defaultRoot: string): BeforeSave {
  return async (current, next) => {
    try {
      return await moveFoldersFirst(current, next, defaultRoot);
    } catch (err) {
      throw new ActionError(
        err instanceof FolderTaken
          ? `已經有「${path.basename(err.folder)}」資料夾，請先把它改名或移走再試`
          : BUSY,
      );
    }
  };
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

/**
 * Adds a 課程, with its weekly class times when given, as one undo entry. A bad class time
 * refuses the whole thing.
 */
export async function addCourse(
  store: Changes,
  input: { name: string; classTimes?: readonly ClassTime[] },
  disk: Disk = NO_DISK,
): Promise<string> {
  const { classTimes = [], ...rest } = input;
  const value = parse(courseInputSchema, rest);
  const times = parseTimes(classTimes, true);
  const name = value.name.trim();
  return store.change(`新增課程：${name}`, (d) => {
    checkName(d, name, null);
    const course: Course = {
      id: crypto.randomUUID(),
      name,
      folder: newFolder(
        name,
        d.courses.map((c) => c.folder),
        disk.entries(workspaceRoot(d, disk.defaultRoot)),
      ),
    };
    d.courses.push(course);
    for (const time of times) d.events.push(classEvent(course, time));
    return course.id;
  });
}

export async function updateCourse(
  store: Changes,
  id: string,
  patch: Partial<{ name: string; classTimes: readonly ClassTime[] }>,
  disk: Disk = NO_DISK,
): Promise<void> {
  parse(idSchema, id);
  const { classTimes, ...rest } = patch;
  const value = parse(coursePatchSchema, rest);
  const times = parseTimes(classTimes ?? [], true);
  await store.change(
    (name: string) => `修改課程：${name}`,
    (d) => {
      const course = findCourse(d, id);
      const before = course.name;
      const name = value.name === undefined ? before : value.name.trim();
      checkName(d, name, id);
      if (name !== before && !path.isAbsolute(course.folder))
        course.folder = newFolder(
          name,
          d.courses.filter((c) => c.id !== id).map((c) => c.folder),
          disk.entries(workspaceRoot(d, disk.defaultRoot)),
          course.folder,
        );
      course.name = name;
      // Class 行程 still named after the course follow the new name.
      for (const e of d.events)
        if (e.courseId === id && e.assignmentId === null && e.title === before)
          e.title = name;
      for (const time of times) d.events.push(classEvent(course, time));
      return name;
    },
  );
}

/**
 * Deletes 課程 with their 作業 and 行程, all or none, as one undo entry; resolves to their names.
 * Their folders stay on disk. A TronClass course is remembered, so 重新整理作業 does not bring it
 * back.
 */
export async function deleteCourses(
  store: Changes,
  ids: readonly string[],
): Promise<string[]> {
  const parsed = parseIds(ids);
  return store.change(
    (names: string[]) =>
      names.length === 1
        ? `刪除課程：${names[0]}`
        : `刪除 ${names.length} 門課程`,
    (d) =>
      parsed.map((id) => {
        const course = findCourse(d, id);
        const { tronclassId } = course;
        if (
          tronclassId !== undefined &&
          !d.tronclassSync.deletedCourses.includes(tronclassId)
        )
          d.tronclassSync.deletedCourses.push(tronclassId);
        d.courses = d.courses.filter((c) => c.id !== id);
        d.assignments = d.assignments.filter((a) => a.courseId !== id);
        d.events = d.events.filter((e) => e.courseId !== id);
        return course.name;
      }),
  );
}

type ClassTime = { date: string; start: string; end: string };

/** The class times as parsed input; `none` allows an empty list. */
function parseTimes(inputs: readonly ClassTime[], none = false): ClassTime[] {
  if (inputs.length > 30 || (!none && inputs.length === 0))
    throw new ActionError(BAD_INPUT);
  return inputs.map((input) => {
    const value = parse(classTimeInputSchema, input);
    if (value.end <= value.start)
      throw new ActionError("結束時間要晚於開始時間");
    return value;
  });
}

/** A weekly class 行程 for a 課程, from `time.date` to the end of its semester. */
function classEvent(course: Course, time: ClassTime): CalendarEvent {
  return {
    id: crypto.randomUUID(),
    title: course.name,
    notes: "",
    ...time,
    repeat: { until: semesterOf(time.date).end, skip: [] },
    courseId: course.id,
    assignmentId: null,
  };
}

/** Weekly class times (1 to 30) for a 課程 as one undo entry; returns the 行程 ids in order. */
export async function addClassTimes(
  store: Changes,
  courseId: string,
  inputs: readonly ClassTime[],
): Promise<string[]> {
  parse(idSchema, courseId);
  const times = parseTimes(inputs);
  return store
    .change(
      (r: { name: string; ids: string[] }) => `新增上課時間：${r.name}`,
      (d) => {
        const course = findCourse(d, courseId);
        const events = times.map((t) => classEvent(course, t));
        d.events.push(...events);
        return { name: course.name, ids: events.map((e) => e.id) };
      },
    )
    .then((r) => r.ids);
}
