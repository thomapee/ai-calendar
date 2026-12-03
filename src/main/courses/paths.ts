import path from "node:path";
import type { Assignment, Course, Data, FolderKind } from "../../shared/types";

/** The 工作資料夾: the student's choice, else the default (文件\AI日曆). */
export function workspaceRoot(
  data: Readonly<Data>,
  defaultRoot: string,
): string {
  return data.settings.workspaceRoot ?? defaultRoot;
}

/** A course folder is relative to the 工作資料夾; absolute only in data from when 重新指定 existed. */
export function courseDir(root: string, course: Course): string {
  return path.resolve(root, course.folder);
}

/** An assignment folder is relative to its course folder; absolute only in data from when 重新指定 existed. */
export function assignmentDir(
  root: string,
  course: Course,
  a: Assignment,
): string {
  return path.resolve(courseDir(root, course), a.folder);
}

/**
 * The folder of a kind for a course (課程, 教材) or an assignment (作業, 附件, 產出); null when
 * the id is unknown.
 */
export function folderOf(
  data: Readonly<Data>,
  defaultRoot: string,
  kind: FolderKind,
  id: string,
): string | null {
  const root = workspaceRoot(data, defaultRoot);
  if (kind === "課程" || kind === "教材") {
    const course = data.courses.find((c) => c.id === id);
    if (!course) return null;
    const dir = courseDir(root, course);
    return kind === "課程" ? dir : path.join(dir, "教材");
  }
  const a = data.assignments.find((x) => x.id === id);
  const course = a && data.courses.find((c) => c.id === a.courseId);
  if (!a || !course) return null;
  const dir = assignmentDir(root, course, a);
  return kind === "作業" ? dir : path.join(dir, kind);
}

/** Every folder the app keeps: each 課程 and its 教材, each 作業 and its 附件 and 產出. */
export function courseFolders(
  data: Readonly<Data>,
  defaultRoot: string,
): string[] {
  const root = workspaceRoot(data, defaultRoot);
  const courses = new Map(data.courses.map((c) => [c.id, c]));
  return [
    ...data.courses.flatMap((c) => {
      const dir = courseDir(root, c);
      return [dir, path.join(dir, "教材")];
    }),
    ...data.assignments.flatMap((a) => {
      const course = courses.get(a.courseId);
      if (!course) return [];
      const dir = assignmentDir(root, course, a);
      return [dir, path.join(dir, "附件"), path.join(dir, "產出")];
    }),
  ];
}
