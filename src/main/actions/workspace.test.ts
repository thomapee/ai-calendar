import path from "node:path";
import type { Store } from "../store";
import { addAssignment } from "./assignments";
import { addCourse } from "./courses";
import { openTempStore } from "./test-helpers";
import { relinkFolder, setWorkspaceRoot } from "./workspace";

let store: Store;
beforeEach(async () => {
  store = await openTempStore();
});

test("relinkFolder stores an absolute folder for a course or a 作業", async () => {
  const c = await addCourse(store, { name: "微積分" });
  const a = await addAssignment(store, c, { title: "報告" });
  const courseDir = path.resolve("/D/課業/微積分");
  const aDir = path.resolve("/D/課業/報告");
  await relinkFolder(store, "課程", c, courseDir);
  await relinkFolder(store, "作業", a, aDir);
  expect(store.data.courses[0]!.folder).toBe(courseDir);
  expect(store.data.assignments[0]!.folder).toBe(aDir);
});

test("relinkFolder refuses a relative path or an unknown id", async () => {
  const c = await addCourse(store, { name: "微積分" });
  await expect(relinkFolder(store, "課程", c, "relative")).rejects.toThrow(
    "輸入有誤",
  );
  await expect(
    relinkFolder(store, "作業", "nope", path.resolve("/x")),
  ).rejects.toThrow("找不到這個作業");
});

test("setWorkspaceRoot sets and clears the 工作資料夾", async () => {
  const dir = path.resolve("/D/課業");
  await setWorkspaceRoot(store, dir);
  expect(store.data.settings.workspaceRoot).toBe(dir);
  await setWorkspaceRoot(store, null);
  expect(store.data.settings.workspaceRoot).toBeNull();
  await expect(setWorkspaceRoot(store, "relative")).rejects.toThrow("輸入有誤");
});
