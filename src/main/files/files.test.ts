import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rename, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { addAssignment, addCourse } from "../actions";
import { followStore } from "../courses";
import { Store } from "../store";
import { createFiles } from "./files";

let dir: string;
let root: string;
let store: Store;
let courseId: string;
let assignmentId: string;
let opened: string[];
let revealed: string[];
let files: ReturnType<typeof createFiles>;

beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "files-"));
  root = path.join(dir, "AI日曆");
  store = (await Store.open(path.join(dir, "data.json"))).store;
  const { idle } = followStore(store, root);
  courseId = await addCourse(store, { name: "微積分" });
  assignmentId = await addAssignment(store, courseId, { title: "期中報告" });
  await idle();
  opened = [];
  revealed = [];
  files = createFiles({
    store,
    defaultRoot: root,
    openPath: (p) => {
      opened.push(p);
      return Promise.resolve("");
    },
    reveal: (p) => {
      revealed.push(p);
    },
    settled: idle,
  });
});

const 教材 = () => path.join(root, "微積分", "教材");

test("a folder that is gone is made again, empty", async () => {
  // Moved away in File Explorer, outside the app.
  await rename(path.join(root, "微積分"), path.join(dir, "搬走了"));
  expect(await files.listFiles("教材", courseId)).toEqual({
    folder: path.join(root, "微積分", "教材"),
    files: [],
  });
  expect(existsSync(教材())).toBe(true);
});

test("files put in the folder outside the app are listed, folders first", async () => {
  await writeFile(path.join(教材(), "b.pdf"), "b");
  await writeFile(path.join(教材(), "a.pdf"), "a");
  await mkdir(path.join(教材(), "z 講義"));
  const listing = await files.listFiles("教材", courseId);
  expect(listing.files.map((f) => [f.name, f.isFolder])).toEqual([
    ["z 講義", true],
    ["a.pdf", false],
    ["b.pdf", false],
  ]);
});

test("unknown ids give the student's messages", async () => {
  await expect(files.listFiles("教材", "nope")).rejects.toThrow(
    "找不到這個課程",
  );
  await expect(files.listFiles("產出", "nope")).rejects.toThrow(
    "找不到這個作業",
  );
});

test("a kind or id that is not one is refused", async () => {
  const escape = String.raw`..\..\..\..\Windows\System32`;
  await expect(files.listFiles(escape as never, assignmentId)).rejects.toThrow(
    "輸入有誤",
  );
  await expect(files.openFolder("教材", 42 as never)).rejects.toThrow(
    "輸入有誤",
  );
  expect(opened).toEqual([]);
});

test("openFolder opens the 作業 folder", async () => {
  await files.openFolder("作業", assignmentId);
  expect(opened).toEqual([path.join(root, "微積分", "作業", "期中報告")]);
});

test("openMaterial opens a 教材 file, and shows a program in File Explorer instead of running it", async () => {
  await writeFile(path.join(教材(), "ch1.pdf"), "pdf");
  await writeFile(path.join(教材(), "setup.exe"), "exe");
  await files.openMaterial(courseId, "ch1.pdf");
  await files.openMaterial(courseId, "setup.exe");
  expect(opened).toEqual([path.join(教材(), "ch1.pdf")]);
  expect(revealed).toEqual([path.join(教材(), "setup.exe")]);
});

test("openMaterial refuses names outside the 教材 folder and files that are not there", async () => {
  await writeFile(path.join(root, "微積分", "secret.txt"), "x");
  for (const name of [
    String.raw`..\secret.txt`,
    "../secret.txt",
    "..",
    "",
    "沒有.pdf",
  ])
    await expect(files.openMaterial(courseId, name)).rejects.toThrow(
      "找不到這個檔案",
    );
  expect(opened).toEqual([]);
});
