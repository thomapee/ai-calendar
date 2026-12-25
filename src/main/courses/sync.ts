import { mkdir } from "node:fs/promises";
import path from "node:path";
import type { Data } from "../../shared/types";
import type { Store } from "../store";
import { clearWay, moveFolder } from "./disk";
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

type FolderChange = {
  from: string | null;
  to: string;
  subfolders: string[];
  /** `to` is a folder the student chose elsewhere, which is as they left it. */
  chosen: boolean;
};

/** The folders a data change gives a new place: renamed from `from`, or new when it is null. */
function folderChanges(
  prev: Readonly<Data>,
  next: Readonly<Data>,
  defaultRoot: string,
): FolderChange[] {
  const prevRoot = workspaceRoot(prev, defaultRoot);
  const root = workspaceRoot(next, defaultRoot);
  const out: FolderChange[] = [];
  for (const course of next.courses) {
    const old = prev.courses.find((c) => c.id === course.id);
    if (old && old.folder === course.folder) continue;
    // A relinked (absolute) folder is the student's own; it is never a rename source.
    const from =
      old && !path.isAbsolute(old.folder) ? courseDir(prevRoot, old) : null;
    out.push({
      from,
      to: courseDir(root, course),
      subfolders: COURSE_SUBFOLDERS,
      chosen: path.isAbsolute(course.folder),
    });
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
    out.push({
      from,
      to: assignmentDir(root, course, a),
      subfolders: ASSIGNMENT_SUBFOLDERS,
      chosen: path.isAbsolute(a.folder),
    });
  }
  return out;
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
  for (const { from, to, subfolders } of folderChanges(prev, next, defaultRoot))
    await follow(from, to, subfolders);
}

/**
 * Renames the folders a data change renames, before it is saved: all of them, or, when Windows
 * refuses one (a file inside is open) or another folder with files has the name, none, and then it
 * throws. Returns what renames them back.
 */
export async function moveFoldersFirst(
  prev: Readonly<Data>,
  next: Readonly<Data>,
  defaultRoot: string,
): Promise<() => Promise<void>> {
  const done: { from: string; to: string }[] = [];
  const back = async () => {
    for (const { from, to } of done.reverse())
      await moveFolder(to, from).catch(() => false);
  };
  for (const { from, to, chosen } of folderChanges(prev, next, defaultRoot)) {
    if (!from) continue;
    try {
      if (!chosen) await clearWay(from, to);
      if (await moveFolder(from, to)) done.push({ from, to });
    } catch (err) {
      await back();
      throw err;
    }
  }
  return back;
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
