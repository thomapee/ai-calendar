import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readdir, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { defaultData } from "./store/defaults";
import { appFolders, resetApp, type ResetDeps } from "./reset";

let dir: string;
let userData: string;
let defaultRoot: string;
beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "reset-"));
  userData = path.join(dir, "userData");
  defaultRoot = path.join(dir, "文件", "AI日曆");
  await mkdir(userData);
});

/** Fakes that note the order of the steps; trashing moves nothing, only records. */
function deps(data = defaultData()) {
  const steps: string[] = [];
  const d: ResetDeps = {
    userData,
    defaultRoot,
    data: () => data,
    trashItem: (p) => {
      steps.push(`trash ${p}`);
      return Promise.resolve();
    },
    stopAgent: () => Promise.resolve(void steps.push("agent")),
    closeStore: () => Promise.resolve(void steps.push("store")),
    clearTronClass: () => Promise.resolve(void steps.push("tronclass")),
    clearBrowserData: () => Promise.resolve(void steps.push("browser")),
    relaunch: () => void steps.push("relaunch"),
  };
  return { d, steps };
}

test("the folders go to the Recycle Bin first, the app's files are deleted, then it restarts", async () => {
  await mkdir(path.join(defaultRoot, "微積分", "教材"), { recursive: true });
  for (const f of [
    "data.json",
    "keys.json",
    "tronclass.json",
    "tronclass-sync.json",
  ])
    await writeFile(path.join(userData, f), "{}");
  await writeFile(path.join(userData, "data.broken-20261127-1000.json"), "x");
  await mkdir(path.join(userData, "conversations", "checkpoints"), {
    recursive: true,
  });
  await mkdir(path.join(userData, "pi"));
  // Electron's own folders are not the app's data.
  await mkdir(path.join(userData, "Local Storage"));

  const { d, steps } = deps();
  await resetApp(d);

  expect(steps).toEqual([
    `trash ${defaultRoot}`,
    "agent",
    "store",
    "tronclass",
    "browser",
    "relaunch",
  ]);
  expect(await readdir(userData)).toEqual(["Local Storage"]);
});

test("if a folder cannot go to the Recycle Bin, nothing else is touched", async () => {
  await mkdir(defaultRoot, { recursive: true });
  await writeFile(path.join(userData, "data.json"), "{}");
  const { d, steps } = deps();
  d.trashItem = () => Promise.reject(new Error("in use"));
  await expect(resetApp(d)).rejects.toThrow("in use");
  expect(steps).toEqual([]);
  expect(existsSync(path.join(userData, "data.json"))).toBe(true);
});

test("in a 工作資料夾 the student chose, only the app's own folders go", async () => {
  const root = path.join(dir, "D", "課業");
  const elsewhere = path.join(dir, "elsewhere", "報告");
  const data = defaultData();
  data.settings.workspaceRoot = root;
  data.courses.push(
    { id: "c1", name: "微積分", color: "#000", folder: "微積分" },
    { id: "c2", name: "國文", color: "#000", folder: "國文" },
  );
  data.assignments.push({
    id: "a1",
    courseId: "c1",
    title: "報告",
    due: null,
    description: "",
    status: "未完成",
    folder: elsewhere,
  });
  await mkdir(path.join(root, "微積分"), { recursive: true });
  await mkdir(path.join(root, "我的其他東西"), { recursive: true });
  await mkdir(elsewhere, { recursive: true });
  // 國文's folder is not on disk, so there is nothing to send.
  expect(appFolders(data, defaultRoot)).toEqual([
    path.join(root, "微積分"),
    elsewhere,
  ]);
});
