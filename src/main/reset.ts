import type { spawn as nodeSpawn } from "node:child_process";
import { existsSync } from "node:fs";
import { readdir, rm } from "node:fs/promises";
import path from "node:path";
import type { Data } from "../shared/types";
import { ActionError } from "./actions";
import { assignmentDir, courseDir, workspaceRoot } from "./courses";

/**
 * The app's own files in `userData`, deleted while the app still runs, so the keys and the account
 * are gone even if the folder itself cannot be removed after it quits.
 */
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
  /** Quits; `userData` as a whole is then removed and the app starts again from nothing. */
  relaunch: () => void;
};

/**
 * 清空所有資料: the AI stops, so it writes nothing more; the student's folders go to the Recycle
 * Bin (if that fails, nothing else is touched); then the data file closes, the app's files are
 * deleted for good, and the app quits so that the rest of `userData` (Electron's caches, which it
 * holds open) can go too.
 */
export async function resetApp(deps: ResetDeps): Promise<void> {
  await deps.stopAgent();
  for (const folder of appFolders(deps.data(), deps.defaultRoot))
    try {
      await deps.trashItem(folder);
    } catch (err) {
      if (err instanceof ActionError) throw err;
      console.error("Recycling:", folder, err);
      throw new ActionError(
        `「${path.basename(folder)}」資料夾移不到資源回收筒，請關閉裡面開著的檔案再試`,
      );
    }
  await deps.closeStore();
  await deps.clearTronClass();
  await deps.clearBrowserData();
  const broken = (await readdir(deps.userData)).filter((n) => BROKEN.test(n));
  for (const name of [...APP_FILES, ...broken])
    await rm(path.join(deps.userData, name), { recursive: true, force: true });
  deps.relaunch();
}

/** `fn`, but a call while one runs gets that one's result: 確定清空 pressed twice clears once. */
export function once<T>(fn: () => Promise<T>): () => Promise<T> {
  let running: Promise<T> | null = null;
  return () => (running ??= fn().finally(() => (running = null)));
}

/** userData folder names `removeAfterExit` may delete: the installed app's and `pnpm dev`'s. */
const USER_DATA_NAMES = new Set(["AI日曆", "ai-calendar"]);

// Run by a hidden PowerShell once the app is gone; the values come in through the environment, so
// no path is ever quoted into the script.
const CLEANUP = `
$ErrorActionPreference = 'SilentlyContinue'
Wait-Process -Id ([int]$env:AIC_PID) -Timeout 60
for ($i = 0; $i -lt 20 -and (Test-Path -LiteralPath $env:AIC_DIR); $i++) {
  Remove-Item -LiteralPath $env:AIC_DIR -Recurse -Force
  if (Test-Path -LiteralPath $env:AIC_DIR) { Start-Sleep -Milliseconds 500 }
}
$a = @($env:AIC_ARGS | ConvertFrom-Json)
if ($a.Count -gt 0) { Start-Process -FilePath $env:AIC_EXE -ArgumentList $a -WorkingDirectory $env:AIC_CWD }
else { Start-Process -FilePath $env:AIC_EXE -WorkingDirectory $env:AIC_CWD }
`;

/**
 * Leaves behind a hidden PowerShell that waits for this process (`pid`) to end, deletes
 * `userData` (retrying while Windows still holds its files) and starts the app again with the
 * same command. Refuses any folder that is not the app's userData.
 */
export function removeAfterExit(
  {
    pid,
    userData,
    exe,
    args,
    cwd,
  }: {
    pid: number;
    userData: string;
    exe: string;
    args: string[];
    cwd: string;
  },
  spawn: typeof nodeSpawn,
): void {
  if (
    !path.isAbsolute(userData) ||
    !USER_DATA_NAMES.has(path.basename(userData))
  )
    throw new Error(`Not the app's userData: ${userData}`);
  spawn(
    "powershell.exe",
    [
      "-NoProfile",
      "-NonInteractive",
      "-ExecutionPolicy",
      "Bypass",
      "-Command",
      CLEANUP,
    ],
    {
      detached: true,
      stdio: "ignore",
      windowsHide: true,
      env: {
        ...process.env,
        AIC_PID: String(pid),
        AIC_DIR: userData,
        AIC_EXE: exe,
        AIC_ARGS: JSON.stringify(args),
        AIC_CWD: cwd,
      },
    },
  ).unref();
}
