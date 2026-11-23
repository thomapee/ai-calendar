import { mkdir } from "node:fs/promises";
import path from "node:path";
import type { Data } from "../../shared/types";
import type { Store } from "../store";
import { moveFolder } from "./disk";
import { setReadOnly } from "./read-only";
import { assignmentDir, courseDir, workspaceRoot } from "./paths";

const COURSE_SUBFOLDERS = ["教材"];
const ASSIGNMENT_SUBFOLDERS = ["附件", "產出"];

async function ensure(dir: string, subfolders: string[]): Promise<void> {
  for (const sub of subfolders)
    await mkdir(path.join(dir, sub), { recursive: true });
}

/** Renames `from` to `to` when only `from` exists, then makes sure `to` and its subfolders exist. */
async function follow(
  from: string | null,
  to: string,
  subfolders: string[],
): Promise<void> {
  try {
    if (from) await moveFolder(from, to);
    await ensure(to, subfolders);
  } catch (err) {
    // One folder Windows refuses must not stop the others; it shows 找不到資料夾 until fixed.
    console.error("Folder sync failed:", from, "->", to, err);
  }
}

/**
 * Makes the disk follow a data change: a new 課程 or 作業 gets its folder, a changed folder path
 * is renamed on disk. Nothing is deleted and no file inside is touched, so undoing a rename
 * renames back and undoing a delete finds the folder still there.
 */
export async function syncFolders(
  prev: Readonly<Data>,
  next: Readonly<Data>,
  defaultRoot: string,
): Promise<void> {
  const prevRoot = workspaceRoot(prev, defaultRoot);
  const root = workspaceRoot(next, defaultRoot);

  for (const course of next.courses) {
    const old = prev.courses.find((c) => c.id === course.id);
    if (old && old.folder === course.folder) continue;
    // A relinked (absolute) folder is the student's own; it is never a rename source.
    const from =
      old && !path.isAbsolute(old.folder) ? courseDir(prevRoot, old) : null;
    const dir = courseDir(root, course);
    await follow(from, dir, COURSE_SUBFOLDERS);
    // 教材 are read-only; files put there outside the app are locked when the folder syncs.
    await setReadOnly(path.join(dir, "教材"), true);
  }

  for (const a of next.assignments) {
    const course = next.courses.find((c) => c.id === a.courseId);
    if (!course) continue;
    const old = prev.assignments.find((x) => x.id === a.id);
    if (old && old.folder === a.folder) continue;
    const oldCourse = old && prev.courses.find((c) => c.id === old.courseId);
    const from =
      old && oldCourse && !path.isAbsolute(old.folder)
        ? assignmentDir(prevRoot, oldCourse, old)
        : null;
    await follow(from, assignmentDir(root, course, a), ASSIGNMENT_SUBFOLDERS);
  }
}

/**
 * Keeps folders in step with every store change, one sync after another. `idle` resolves once
 * the syncs queued so far are done.
 */
export function followStore(
  store: Store,
  defaultRoot: string,
): { idle: () => Promise<void> } {
  let prev = store.data;
  let queue = Promise.resolve();
  store.onChange((next) => {
    const before = prev;
    prev = next;
    queue = queue
      .then(() => syncFolders(before, next, defaultRoot))
      .catch((err: unknown) => console.error("Folder sync failed:", err));
  });
  return { idle: () => queue };
}
