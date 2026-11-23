import { existsSync } from "node:fs";
import {
  mkdir,
  mkdtemp,
  readFile,
  rename,
  stat,
  writeFile,
} from "node:fs/promises";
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
let trashed: string[];
let openResult: string;
let files: ReturnType<typeof createFiles>;
let settled: () => Promise<void>;

const writable = async (p: string) => ((await stat(p)).mode & 0o200) !== 0;

beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "files-"));
  root = path.join(dir, "AI日曆");
  store = (await Store.open(path.join(dir, "data.json"))).store;
  const { idle } = followStore(store, root);
  settled = idle;
  courseId = await addCourse(store, { name: "微積分" });
  assignmentId = await addAssignment(store, courseId, { title: "期中報告" });
  await idle();
  trashed = [];
  openResult = "";
  files = createFiles({
    store,
    defaultRoot: root,
    trashItem: (p) => {
      trashed.push(p);
      return Promise.resolve();
    },
    openPath: () => Promise.resolve(openResult),
    settled: () => settled(),
  });
});

const 教材 = () => path.join(root, "微積分", "教材");

async function source(name: string, content = "x"): Promise<string> {
  const p = path.join(dir, "src", name);
  await mkdir(path.dirname(p), { recursive: true });
  await writeFile(p, content);
  return p;
}

test("a missing folder is listed as missing, not as an error", async () => {
  // Moved away in File Explorer, outside the app.
  await rename(path.join(root, "微積分"), path.join(dir, "搬走了"));
  expect(await files.listFiles("教材", courseId)).toEqual({
    folder: path.join(root, "微積分", "教材"),
    missing: true,
    files: [],
  });
});

test("files put in the folder outside the app are listed, folders first", async () => {
  await writeFile(path.join(教材(), "b.pdf"), "b");
  await writeFile(path.join(教材(), "a.pdf"), "a");
  await mkdir(path.join(教材(), "z 講義"));
  const listing = await files.listFiles("教材", courseId);
  expect(listing.missing).toBe(false);
  expect(listing.files.map((f) => [f.name, f.isFolder])).toEqual([
    ["z 講義", true],
    ["a.pdf", false],
    ["b.pdf", false],
  ]);
});

test("addFiles copies, keeps the original and never overwrites", async () => {
  const src = await source("講義.pdf", "one");
  expect(await files.addFiles("附件", assignmentId, [src])).toEqual([
    "講義.pdf",
  ]);
  expect(await files.addFiles("附件", assignmentId, [src])).toEqual([
    "講義 (2).pdf",
  ]);
  expect(existsSync(src)).toBe(true);
  const listing = await files.listFiles("附件", assignmentId);
  expect(listing.files.map((f) => f.name)).toEqual([
    "講義 (2).pdf",
    "講義.pdf",
  ]);
});

test("addFiles copies a folder with its contents", async () => {
  await source(path.join("資料", "1.txt"), "1");
  await files.addFiles("產出", assignmentId, [path.join(dir, "src", "資料")]);
  const copied = path.join(
    root,
    "微積分",
    "作業",
    "期中報告",
    "產出",
    "資料",
    "1.txt",
  );
  expect(await readFile(copied, "utf8")).toBe("1");
});

test("教材 added through the app are read-only; listing does not touch the files", async () => {
  await files.addFiles("教材", courseId, [await source("第1章.pdf")]);
  expect(await writable(path.join(教材(), "第1章.pdf"))).toBe(false);
  await writeFile(path.join(教材(), "外面.pdf"), "x");
  await files.listFiles("教材", courseId);
  expect(await writable(path.join(教材(), "外面.pdf"))).toBe(true);
});

test("教材 added as a folder are read-only all the way down", async () => {
  await source(path.join("講義", "深", "1.txt"), "1");
  await files.addFiles("教材", courseId, [path.join(dir, "src", "講義")]);
  expect(await writable(path.join(教材(), "講義", "深", "1.txt"))).toBe(false);
});

test("trashing a read-only 教材 clears the attribute first", async () => {
  await files.addFiles("教材", courseId, [await source("第1章.pdf")]);
  const target = path.join(教材(), "第1章.pdf");
  await files.trashFile("教材", courseId, "第1章.pdf");
  expect(trashed).toEqual([target]);
  expect(await writable(target)).toBe(true);
});

test("names that leave the folder are refused", async () => {
  for (const name of ["..\\x", "../x", "a/b", "", ".."]) {
    await expect(files.trashFile("教材", courseId, name)).rejects.toThrow(
      "找不到這個檔案",
    );
  }
  await expect(files.trashFile("教材", courseId, "沒有.pdf")).rejects.toThrow(
    "找不到這個檔案",
  );
  expect(trashed).toEqual([]);
});

test("openFile reports a file Windows cannot open", async () => {
  await files.addFiles("教材", courseId, [await source("a.xyz")]);
  openResult = "No application is associated";
  await expect(files.openFile("教材", courseId, "a.xyz")).rejects.toThrow(
    "無法開啟這個檔案",
  );
});

test("unknown ids and missing folders give the student's messages", async () => {
  await expect(files.listFiles("教材", "nope")).rejects.toThrow(
    "找不到這個課程",
  );
  await expect(files.listFiles("產出", "nope")).rejects.toThrow(
    "找不到這個作業",
  );
  await rename(path.join(root, "微積分"), path.join(dir, "搬走了"));
  await expect(
    files.addFiles("教材", courseId, [await source("a.pdf")]),
  ).rejects.toThrow("找不到資料夾");
  await expect(files.openFolder("課程", courseId)).rejects.toThrow(
    "找不到資料夾",
  );
});

test("ensureFolder recreates a missing folder with its subfolders", async () => {
  await store.change("move", (d) => {
    d.courses[0]!.folder = "新的";
  });
  await files.ensureFolder("課程", courseId);
  expect(existsSync(path.join(root, "新的", "教材"))).toBe(true);
  await files.ensureFolder("作業", assignmentId);
  expect(existsSync(path.join(root, "新的", "作業", "期中報告", "產出"))).toBe(
    true,
  );
});

test("a kind or name that would leave the course folders is refused", async () => {
  let opened = "";
  const f = createFiles({
    store,
    defaultRoot: root,
    trashItem: () => Promise.resolve(),
    openPath: (p) => {
      opened = p;
      return Promise.resolve("");
    },
    settled: () => Promise.resolve(),
  });
  const escape = "..\..\..\..\Windows\System32";
  await expect(
    f.openFile(escape as never, assignmentId, "calc.exe"),
  ).rejects.toThrow("輸入有誤");
  await expect(f.listFiles(escape as never, assignmentId)).rejects.toThrow(
    "輸入有誤",
  );
  await expect(f.openFolder("教材", 42 as never)).rejects.toThrow("輸入有誤");
  expect(opened).toBe("");
});
