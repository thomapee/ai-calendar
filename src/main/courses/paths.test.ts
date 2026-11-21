import path from "node:path";
import type { Assignment, Course, Data } from "../../shared/types";
import { defaultData } from "../store";
import { folderOf, workspaceRoot } from "./paths";

const ROOT = path.resolve("/root/AI日曆");

function data(): Data {
  const d = defaultData();
  const course: Course = {
    id: "c1",
    name: "微積分",
    color: "#4f7cff",
    folder: "微積分",
  };
  const a: Assignment = {
    id: "a1",
    courseId: "c1",
    title: "期中報告",
    due: null,
    description: "",
    status: "未完成",
    folder: path.join("作業", "期中報告"),
    steps: [],
  };
  d.courses.push(course);
  d.assignments.push(a);
  return d;
}

test("workspaceRoot is the setting when set, else the default", () => {
  const d = data();
  expect(workspaceRoot(d, ROOT)).toBe(ROOT);
  d.settings.workspaceRoot = path.resolve("/elsewhere");
  expect(workspaceRoot(d, ROOT)).toBe(path.resolve("/elsewhere"));
});

test("folderOf finds a course's folders", () => {
  const d = data();
  expect(folderOf(d, ROOT, "課程", "c1")).toBe(path.join(ROOT, "微積分"));
  expect(folderOf(d, ROOT, "教材", "c1")).toBe(
    path.join(ROOT, "微積分", "教材"),
  );
});

test("folderOf finds an assignment's folders inside its course", () => {
  const d = data();
  const dir = path.join(ROOT, "微積分", "作業", "期中報告");
  expect(folderOf(d, ROOT, "作業", "a1")).toBe(dir);
  expect(folderOf(d, ROOT, "附件", "a1")).toBe(path.join(dir, "附件"));
  expect(folderOf(d, ROOT, "產出", "a1")).toBe(path.join(dir, "產出"));
});

test("folderOf uses an absolute folder as is", () => {
  const d = data();
  const abs = path.resolve("/D/課業/微積分");
  d.courses[0]!.folder = abs;
  expect(folderOf(d, ROOT, "教材", "c1")).toBe(path.join(abs, "教材"));
});

test("folderOf gives null for an unknown id", () => {
  const d = data();
  expect(folderOf(d, ROOT, "產出", "nope")).toBeNull();
  expect(folderOf(d, ROOT, "教材", "a1")).toBeNull();
});
