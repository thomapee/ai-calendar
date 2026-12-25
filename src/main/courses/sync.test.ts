import { existsSync } from "node:fs";
import {
  mkdir,
  mkdtemp,
  open,
  readFile,
  writeFile,
  readdir,
} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  addAssignment,
  addCourse,
  deleteCourses,
  folderGuard,
  updateCourse,
} from "../actions";
import { Store } from "../store";
import { followStore } from "./sync";

let root: string;
let store: Store;
let idle: () => Promise<void>;

beforeEach(async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "sync-"));
  root = path.join(dir, "AI日曆");
  store = (await Store.open(path.join(dir, "data.json"))).store;
  idle = followStore(store, root).idle;
  const guard = folderGuard(root);
  store.beforeSave(async (current, next) => {
    await idle();
    return guard(current, next);
  });
});

test("a new course gets its folder with 教材", async () => {
  await addCourse(store, { name: "微積分" });
  await idle();
  expect(existsSync(path.join(root, "微積分", "教材"))).toBe(true);
});

test("a new 作業 gets its folder with 附件 and 產出", async () => {
  const c = await addCourse(store, { name: "微積分" });
  await addAssignment(store, c, { title: "期中報告" });
  await idle();
  const dir = path.join(root, "微積分", "作業", "期中報告");
  expect(existsSync(path.join(dir, "附件"))).toBe(true);
  expect(existsSync(path.join(dir, "產出"))).toBe(true);
});

test("renaming a course renames its folder with its files, and undo renames it back", async () => {
  const c = await addCourse(store, { name: "微積分" });
  await idle();
  const file = path.join(root, "微積分", "教材", "第1章.pdf");
  await writeFile(file, "pdf");

  await updateCourse(store, c, { name: "微積分二" });
  await idle();
  expect(existsSync(path.join(root, "微積分"))).toBe(false);
  expect(
    await readFile(path.join(root, "微積分二", "教材", "第1章.pdf"), "utf8"),
  ).toBe("pdf");

  await store.undo();
  await idle();
  expect(await readFile(file, "utf8")).toBe("pdf");
  expect(existsSync(path.join(root, "微積分二"))).toBe(false);
});

test("an undo whose folder is in use is refused, and the data and the disk still agree", async () => {
  const c = await addCourse(store, { name: "微積分" });
  await idle();
  await updateCourse(store, c, { name: "微積分二" });
  await idle();
  const held = await open(path.join(root, "微積分二", "教材", "開著.txt"), "w");
  await expect(store.undo()).rejects.toThrow("請先關閉再試");
  expect(store.data.courses[0]!.name).toBe("微積分二");
  expect(existsSync(path.join(root, "微積分二"))).toBe(true);
  await held.close();
  await store.undo();
  await idle();
  expect(store.data.courses[0]!.name).toBe("微積分");
  expect(existsSync(path.join(root, "微積分", "教材", "開著.txt"))).toBe(true);
});

test("a rename whose folder is in use is refused, and the course stays as it was", async () => {
  const c = await addCourse(store, { name: "微積分" });
  await idle();
  const held = await open(path.join(root, "微積分", "教材", "開著.txt"), "w");
  await expect(updateCourse(store, c, { name: "數學" })).rejects.toThrow(
    "請先關閉再試",
  );
  await held.close();
  expect(store.data.courses[0]).toMatchObject({
    name: "微積分",
    folder: "微積分",
  });
  expect(existsSync(path.join(root, "微積分"))).toBe(true);
});

test("deleting a course leaves its folder, and undo finds it again", async () => {
  const c = await addCourse(store, { name: "微積分" });
  await idle();
  const file = path.join(root, "微積分", "教材", "a.txt");
  await writeFile(file, "x");
  await deleteCourses(store, [c]);
  await idle();
  expect(existsSync(file)).toBe(true);
  await store.undo();
  await idle();
  expect(existsSync(file)).toBe(true);
});

test("undoing a rename finds the name taken by an empty folder a new course left, and still gets its files back", async () => {
  const c = await addCourse(store, { name: "微積分" });
  // Not waited for: the folder is made before it is renamed, and not again after.
  await updateCourse(store, c, { name: "數學" });
  await idle();
  expect(await readdir(root)).toEqual(["數學"]);
  await writeFile(path.join(root, "數學", "教材", "a.txt"), "a");
  await addCourse(store, { name: "微積分" });
  await idle();
  await store.undo();
  await store.undo();
  await idle();
  expect(
    await readFile(path.join(root, "微積分", "教材", "a.txt"), "utf8"),
  ).toBe("a");
  expect(await readdir(root)).toEqual(["微積分"]);
});

test("renaming onto a folder with files is refused, and both stay", async () => {
  const c = await addCourse(store, { name: "微積分" });
  await idle();
  await writeFile(path.join(root, "微積分", "教材", "a.txt"), "a");
  await mkdir(path.join(root, "數學"), { recursive: true });
  await writeFile(path.join(root, "數學", "b.txt"), "b");

  await expect(updateCourse(store, c, { name: "數學" })).rejects.toThrow(
    "已經有「數學」資料夾",
  );
  await idle();
  expect(store.data.courses[0]!.name).toBe("微積分");
  expect(existsSync(path.join(root, "微積分", "教材", "a.txt"))).toBe(true);
  expect(existsSync(path.join(root, "數學", "b.txt"))).toBe(true);
});

test("a rename that only changes letter case renames the folder", async () => {
  const c = await addCourse(store, { name: "calc" });
  await idle();
  await updateCourse(store, c, { name: "Calc" });
  await idle();
  expect(await readdir(root)).toEqual(["Calc"]);
});

test("undoing a move to an outside folder never moves it into the workspace", async () => {
  const c = await addCourse(store, { name: "微積分" });
  await addAssignment(store, c, { title: "報告" });
  await idle();
  const outside = path.join(path.dirname(root), "outside");
  const outsideAssignment = path.join(path.dirname(root), "outside-a");
  await mkdir(outside, { recursive: true });
  await mkdir(outsideAssignment, { recursive: true });
  await writeFile(path.join(outside, "keep.txt"), "k");
  await writeFile(path.join(outsideAssignment, "keep.txt"), "k");
  // A folder outside the workspace, as 重新指定 set in earlier versions.
  await store.change("outside", (d) => {
    d.courses[0]!.folder = outside;
    d.assignments[0]!.folder = outsideAssignment;
  });
  await idle();

  await store.undo();
  await store.undo();
  await idle();
  expect(existsSync(path.join(outside, "keep.txt"))).toBe(true);
  expect(existsSync(path.join(outsideAssignment, "keep.txt"))).toBe(true);
  expect(existsSync(path.join(root, "微積分", "教材"))).toBe(true);
});
