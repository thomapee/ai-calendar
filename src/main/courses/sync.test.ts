import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  addAssignment,
  addCourse,
  deleteCourse,
  relinkFolder,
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

test("syncing a course folder makes its 教材 read-only, files inside folders too", async () => {
  const c = await addCourse(store, { name: "微積分" });
  await idle();
  const deep = path.join(root, "微積分", "教材", "講義");
  await mkdir(deep);
  await writeFile(path.join(deep, "1.txt"), "1");
  await updateCourse(store, c, { name: "微積分二" });
  await idle();
  const moved = path.join(root, "微積分二", "教材", "講義", "1.txt");
  expect((await stat(moved)).mode & 0o200).toBe(0);
});

test("deleting a course leaves its folder, and undo finds it again", async () => {
  const c = await addCourse(store, { name: "微積分" });
  await idle();
  const file = path.join(root, "微積分", "教材", "a.txt");
  await writeFile(file, "x");
  await deleteCourse(store, c);
  await idle();
  expect(existsSync(file)).toBe(true);
  await store.undo();
  await idle();
  expect(existsSync(file)).toBe(true);
});

test("renaming onto a folder that already exists removes neither folder", async () => {
  const c = await addCourse(store, { name: "微積分" });
  await idle();
  await writeFile(path.join(root, "微積分", "教材", "a.txt"), "a");
  await mkdir(path.join(root, "數學"), { recursive: true });
  await writeFile(path.join(root, "數學", "b.txt"), "b");

  await updateCourse(store, c, { name: "數學" });
  await idle();
  expect(existsSync(path.join(root, "微積分", "教材", "a.txt"))).toBe(true);
  expect(existsSync(path.join(root, "數學", "b.txt"))).toBe(true);
  expect(existsSync(path.join(root, "數學", "教材"))).toBe(true);
});

test("a rename that only changes letter case renames the folder", async () => {
  const c = await addCourse(store, { name: "calc" });
  await idle();
  await updateCourse(store, c, { name: "Calc" });
  await idle();
  const { readdir } = await import("node:fs/promises");
  expect(await readdir(root)).toEqual(["Calc"]);
});

test("undoing a relink never moves the outside folder into the workspace", async () => {
  const c = await addCourse(store, { name: "微積分" });
  const a = await addAssignment(store, c, { title: "報告" });
  await idle();
  const outside = path.join(path.dirname(root), "outside");
  const outsideAssignment = path.join(path.dirname(root), "outside-a");
  await mkdir(outside, { recursive: true });
  await mkdir(outsideAssignment, { recursive: true });
  await writeFile(path.join(outside, "keep.txt"), "k");
  await writeFile(path.join(outsideAssignment, "keep.txt"), "k");
  await relinkFolder(store, "課程", c, outside);
  await relinkFolder(store, "作業", a, outsideAssignment);
  await idle();

  await store.undo();
  await store.undo();
  await idle();
  expect(existsSync(path.join(outside, "keep.txt"))).toBe(true);
  expect(existsSync(path.join(outsideAssignment, "keep.txt"))).toBe(true);
  expect(existsSync(path.join(root, "微積分", "教材"))).toBe(true);
});
