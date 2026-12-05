import path from "node:path";
import { fromMinutes, LAST_MINUTE, toMinutes } from "../../shared/calendar";
import {
  assignmentInputSchema,
  assignmentPatchSchema,
  idSchema,
  scheduleInputSchema,
} from "../../shared/schema";
import type { Assignment, CalendarEvent, Data } from "../../shared/types";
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
import { ActionError, parse, parseIds } from "./errors";

/** How long a 讀書時段 is when no end is given. */
const STUDY_MINUTES = 60;

const CHANGED = "資料剛剛有變動，請再試一次";

const ASSIGNMENTS = "作業";

export function findAssignment(data: Readonly<Data>, id: string): Assignment {
  const a = data.assignments.find((x) => x.id === id);
  if (!a) throw new ActionError("找不到這個作業");
  return a;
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
        // 讀書時段 still named after the 作業 follow the new title.
        for (const e of d.events)
          if (e.assignmentId === id && e.title === before) e.title = title;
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

/**
 * Removes a 作業 and the 行程 planned for it; its folder stays on disk. A TronClass 作業 is
 * remembered, so 重新整理作業 does not bring it back.
 */
/** Deletes 作業 with their 讀書時段, all or none, as one undo entry; resolves to their titles. */
export async function deleteAssignments(
  store: Changes,
  ids: readonly string[],
): Promise<string[]> {
  const parsed = parseIds(ids);
  return store.change(
    (titles: string[]) =>
      titles.length === 1
        ? `刪除作業：${titles[0]}`
        : `刪除 ${titles.length} 份作業`,
    (d) =>
      parsed.map((id) => {
        const a = findAssignment(d, id);
        const { tronclassId } = a;
        if (
          tronclassId !== undefined &&
          !d.tronclassSync.deletedHomeworks.includes(tronclassId)
        )
          d.tronclassSync.deletedHomeworks.push(tronclassId);
        d.assignments = d.assignments.filter((x) => x.id !== id);
        d.events = d.events.filter((e) => e.assignmentId !== id);
        return a.title;
      }),
  );
}

type StudySession = {
  assignmentId: string;
  date: string;
  start: string;
  end?: string;
};

/**
 * Plans 讀書時段, all or none, as one undo entry: each a one-off 行程 named after its 作業,
 * linked to it, an hour long unless an end is given, cut at 23:59. Resolves to their ids.
 */
export async function scheduleAssignments(
  store: Changes,
  sessions: readonly StudySession[],
): Promise<string[]> {
  parseIds(sessions.map((s) => s.assignmentId));
  const planned = sessions.map((s) => {
    const value = parse(scheduleInputSchema, {
      date: s.date,
      start: s.start,
      ...(s.end !== undefined && { end: s.end }),
    });
    const startMin = toMinutes(value.start);
    const endMin = Math.min(
      value.end ? toMinutes(value.end) : startMin + STUDY_MINUTES,
      LAST_MINUTE,
    );
    if (endMin <= startMin) throw new ActionError("結束時間要晚於開始時間");
    return { ...value, id: s.assignmentId, end: fromMinutes(endMin) };
  });
  const added = await store.change(
    (r: { title: string }[]) =>
      r.length === 1
        ? `安排讀書時段：${r[0]!.title}`
        : `安排 ${r.length} 個讀書時段`,
    (d) =>
      planned.map((p) => {
        const assignment = findAssignment(d, p.id);
        const event: CalendarEvent = {
          id: crypto.randomUUID(),
          title: assignment.title,
          notes: "",
          date: p.date,
          start: p.start,
          end: p.end,
          repeat: null,
          courseId: assignment.courseId,
          assignmentId: assignment.id,
        };
        d.events.push(event);
        return { id: event.id, title: assignment.title };
      }),
  );
  return added.map((r) => r.id);
}
