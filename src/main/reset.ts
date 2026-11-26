import { existsSync } from "node:fs";
import { readdir, rm } from "node:fs/promises";
import path from "node:path";
import type { Data } from "../shared/types";
import { assignmentDir, courseDir, workspaceRoot } from "./courses";

/** What 清空所有資料 deletes in `userData`: the app's own files, not Electron's caches. */
const APP_FILES = [
  "data.json",
  "keys.json",
  "tronclass.json",
  "tronclass-sync.json",
  "conversations",
  "pi",
  "pycache",
];

/** Earlier data files set aside as broken (`data.broken-<stamp>.json`). */
const BROKEN = /^data\.broken-.*\.json$/;

/**
 * The folders the app made for the student: the default 工作資料夾 as a whole, or, for one the
 * student chose (which may hold other things), only the 課程 folders and any 作業 folder kept
 * elsewhere. Only those on disk are listed.
 */
export function appFolders(
  data: Readonly<Data>,
  defaultRoot: string,
): string[] {
  const root = workspaceRoot(data, defaultRoot);
  const folders =
    data.settings.workspaceRoot === null
      ? [root]
      : [
          ...data.courses.map((c) => courseDir(root, c)),
          ...data.assignments
            .filter((a) => path.isAbsolute(a.folder))
            .flatMap((a) => {
              const course = data.courses.find((c) => c.id === a.courseId);
              return course ? [assignmentDir(root, course, a)] : [];
            }),
        ];
  return [...new Set(folders)].filter((f) => existsSync(f));
}

export type ResetDeps = {
  userData: string;
  defaultRoot: string;
  data: () => Readonly<Data>;
  /** Sends a folder to the Recycle Bin (`shell.trashItem`). */
  trashItem: (fullPath: string) => Promise<void>;
  /** Stops a running AI and drops its session. */
  stopAgent: () => Promise<void>;
  /** Waits for queued saves and folder moves, then refuses any further change. */
  closeStore: () => Promise<void>;
  /** Forgets the TronClass account and its sign-in. */
  clearTronClass: () => Promise<void>;
  /** Clears the app window's cookies and storage. */
  clearBrowserData: () => Promise<void>;
  /** Starts the app again from nothing. */
  relaunch: () => void;
};

/**
 * 清空所有資料: the student's folders go to the Recycle Bin first (if that fails, nothing else is
 * touched), then the AI and the data file stop, the app's files are deleted for good, and the app
 * starts again as new.
 */
export async function resetApp(deps: ResetDeps): Promise<void> {
  for (const folder of appFolders(deps.data(), deps.defaultRoot))
    await deps.trashItem(folder);
  await deps.stopAgent();
  await deps.closeStore();
  await deps.clearTronClass();
  await deps.clearBrowserData();
  const broken = (await readdir(deps.userData)).filter((n) => BROKEN.test(n));
  for (const name of [...APP_FILES, ...broken])
    await rm(path.join(deps.userData, name), { recursive: true, force: true });
  deps.relaunch();
}
