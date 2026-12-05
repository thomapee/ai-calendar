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
  courseDir,
  folderName,
  moveFoldersFirst,
  NO_DISK,
  uniqueName,
  workspaceRoot,
  type Disk,
} from "../courses";
import type { Changes, Store } from "../store";
import { ActionError, BAD_INPUT, parse, parseIds } from "./errors";

const BUSY = "資料夾裡有檔案正在使用，請先關閉再改名";
const CHANGED = "資料剛剛有變動，請再試一次";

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
async function moveOrRefuse(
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

/**
 * Renames a folder, then runs `commit` (the data change). When the commit fails the folder is
 * renamed back, best effort, so the disk keeps agreeing with the data.
 */
export async function moveThen<T>(
  disk: Disk,
  from: string,
  to: string,
  commit: () => Promise<T>,
): Promise<T> {
  await moveOrRefuse(disk, from, to);
  try {
    return await commit();
  } catch (err) {
    try {
      await disk.move(to, from);
    } catch (undoErr) {
      console.error(
        "Could not rename the folder back:",
        to,
        "->",
        from,
        undoErr,
      );
    }
    throw err;
  }
}

/**
 * 復原 or 重做: the folders the step renames are renamed first, so a folder in use refuses the
 * step and the data and the disk keep agreeing.
 */
export function undoStep(
  store: Pick<Store, "undo" | "redo">,
  which: "undo" | "redo",
  defaultRoot: string,
): Promise<string | null> {
  return store[which](async (current, target) => {
    try {
      return await moveFoldersFirst(current, target, defaultRoot);
    } catch {
      throw new ActionError("資料夾裡有檔案正在使用，請先關閉再試");
    }
  });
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
    for (const time of times) d.events.push(classEvent(d, course, time));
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
  // The folder move is planned from the data as it is now, and checked again on the data the
  // change gets; the name and everything else are computed there.
  const current = findCourse(store.data, id);
  const newName = (c: Course) =>
    value.name === undefined ? c.name : value.name.trim();
  const planned = newName(current);
  checkName(store.data, planned, id);
  const root = workspaceRoot(store.data, disk.defaultRoot);
  const renamed = planned !== current.name && !path.isAbsolute(current.folder);
  const folder = renamed
    ? newFolder(
        planned,
        store.data.courses.filter((c) => c.id !== id).map((c) => c.folder),
        disk.entries(root),
        current.folder,
      )
    : current.folder;

  const commit = () =>
    store.change(
      (name: string) => `修改課程：${name}`,
      (d) => {
        const course = findCourse(d, id);
        const name = newName(course);
        checkName(d, name, id);
        if (folder !== current.folder && course.folder !== current.folder)
          throw new ActionError(CHANGED);
        const before = course.name;
        course.name = name;
        if (folder !== current.folder) course.folder = folder;
        // Class 行程 still named after the course follow the new name.
        for (const e of d.events)
          if (
            e.courseId === id &&
            e.assignmentId === null &&
            e.title === before
          )
            e.title = name;
        for (const time of times) d.events.push(classEvent(d, course, time));
        return name;
      },
    );
  if (folder === current.folder) return commit().then(() => undefined);
  return moveThen(
    disk,
    courseDir(root, current),
    courseDir(root, { ...current, folder }),
    commit,
  ).then(() => undefined);
}

/**
 * Removes a 課程 with its 作業 and every 行程 linked to it; its folder stays on disk. A TronClass
 * course is remembered, so 重新整理作業 does not bring it back.
 */
/** Deletes 課程 with their 作業 and 行程, all or none, as one undo entry; resolves to their names. */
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
function classEvent(
  d: Readonly<Data>,
  course: Course,
  time: ClassTime,
): CalendarEvent {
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
        const events = times.map((t) => classEvent(d, course, t));
        d.events.push(...events);
        return { name: course.name, ids: events.map((e) => e.id) };
      },
    )
    .then((r) => r.ids);
}
