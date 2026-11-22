import path from "node:path";
import type { Store } from "../store";
import {
  addAssignment,
  addStep,
  addSteps,
  deleteAssignment,
  deleteStep,
  scheduleStep,
  updateAssignment,
  updateStep,
} from "./assignments";
import { addCourse } from "./courses";
import { openTempStore } from "./test-helpers";

let store: Store;
let courseId: string;
beforeEach(async () => {
  store = await openTempStore();
  courseId = await addCourse(store, { name: "微積分" });
});

const assignment = (id: string) =>
  store.data.assignments.find((a) => a.id === id)!;
const step = (aId: string, id: string) =>
  assignment(aId).steps.find((s) => s.id === id)!;

test("addAssignment stores it as 未完成 with a folder under 作業", async () => {
  const id = await addAssignment(store, courseId, {
    title: " 期中報告 ",
    due: "2026-11-28T23:59",
  });
  expect(assignment(id)).toMatchObject({
    courseId,
    title: "期中報告",
    due: "2026-11-28T23:59",
    description: "",
    status: "未完成",
    folder: path.join("作業", "期中報告"),
    steps: [],
  });
});

test("two 作業 with one title in a course get distinct folders", async () => {
  const a = await addAssignment(store, courseId, { title: "報告" });
  const b = await addAssignment(store, courseId, { title: "報告" });
  expect(assignment(a).folder).toBe(path.join("作業", "報告"));
  expect(assignment(b).folder).toBe(path.join("作業", "報告 (2)"));
});

test("addAssignment refuses an empty title, a bare date and an unknown course", async () => {
  await expect(addAssignment(store, courseId, { title: " " })).rejects.toThrow(
    "請輸入作業標題",
  );
  await expect(
    addAssignment(store, courseId, { title: "x", due: "2026-11-28" }),
  ).rejects.toThrow("輸入有誤");
  await expect(addAssignment(store, "nope", { title: "x" })).rejects.toThrow(
    "找不到這個課程",
  );
});

test("updateAssignment renames its folder and changes status", async () => {
  const id = await addAssignment(store, courseId, { title: "報告" });
  await updateAssignment(store, id, { title: "期末報告", status: "已繳交" });
  expect(assignment(id)).toMatchObject({
    title: "期末報告",
    status: "已繳交",
    folder: path.join("作業", "期末報告"),
  });
  await updateAssignment(store, id, { due: null, description: "讀第三章" });
  expect(assignment(id)).toMatchObject({ due: null, description: "讀第三章" });
});

test("steps are added, changed and removed", async () => {
  const a = await addAssignment(store, courseId, { title: "報告" });
  const s = await addStep(store, a, { title: "找資料", minutes: 90 });
  expect(step(a, s)).toEqual({
    id: s,
    title: "找資料",
    minutes: 90,
    done: false,
  });
  await updateStep(store, s, { done: true, minutes: null });
  expect(step(a, s)).toMatchObject({ done: true, minutes: null });
  await expect(addStep(store, a, { title: "" })).rejects.toThrow(
    "請輸入步驟名稱",
  );
  await expect(addStep(store, a, { title: "x", minutes: 0 })).rejects.toThrow(
    "輸入有誤",
  );
  await expect(updateStep(store, "nope", { done: true })).rejects.toThrow(
    "找不到這個步驟",
  );
});

test("scheduleStep makes a linked 行程 as long as the estimate", async () => {
  const a = await addAssignment(store, courseId, { title: "報告" });
  const s = await addStep(store, a, { title: "找資料", minutes: 90 });
  const id = await scheduleStep(store, s, {
    date: "2026-11-25",
    start: "19:00",
  });
  expect(store.data.events.find((e) => e.id === id)).toMatchObject({
    title: "報告：找資料",
    date: "2026-11-25",
    start: "19:00",
    end: "20:30",
    repeat: null,
    categoryId: null,
    courseId,
    assignmentId: a,
    stepId: s,
  });
});

test("scheduleStep uses 1 hour without an estimate and stops at 23:59", async () => {
  const a = await addAssignment(store, courseId, { title: "報告" });
  const none = await addStep(store, a, { title: "a" });
  const long = await addStep(store, a, { title: "b", minutes: 120 });
  const e1 = await scheduleStep(store, none, {
    date: "2026-11-25",
    start: "14:00",
  });
  const e2 = await scheduleStep(store, long, {
    date: "2026-11-25",
    start: "23:30",
  });
  const end = (id: string) => store.data.events.find((e) => e.id === id)!.end;
  expect(end(e1)).toBe("15:00");
  expect(end(e2)).toBe("23:59");
  await expect(
    scheduleStep(store, none, { date: "2026-11-25", start: "23:59" }),
  ).rejects.toThrow("結束時間要晚於開始時間");
});

test("deleting a step or a 作業 removes the 行程 planned for it", async () => {
  const a = await addAssignment(store, courseId, { title: "報告" });
  const s1 = await addStep(store, a, { title: "a" });
  const s2 = await addStep(store, a, { title: "b" });
  await scheduleStep(store, s1, { date: "2026-11-25", start: "14:00" });
  await scheduleStep(store, s2, { date: "2026-11-26", start: "14:00" });
  await deleteStep(store, s1);
  expect(store.data.events.map((e) => e.stepId)).toEqual([s2]);
  expect(assignment(a).steps.map((s) => s.id)).toEqual([s2]);
  await deleteAssignment(store, a);
  expect(store.data.events).toEqual([]);
  expect(store.data.assignments).toEqual([]);
});

test("addSteps adds all steps as one undo entry", async () => {
  const a = await addAssignment(store, courseId, { title: "期中報告" });
  const ids = await addSteps(store, a, [
    { title: " 讀資料 ", minutes: 60 },
    { title: "寫初稿" },
    { title: "修改", minutes: null },
  ]);
  expect(ids).toHaveLength(3);
  expect(assignment(a).steps).toEqual([
    { id: ids[0], title: "讀資料", minutes: 60, done: false },
    { id: ids[1], title: "寫初稿", minutes: null, done: false },
    { id: ids[2], title: "修改", minutes: null, done: false },
  ]);
  expect(await store.undo()).toBe("新增 3 個步驟：期中報告");
  expect(assignment(a).steps).toEqual([]);
});

test("addSteps labels a single step by its title", async () => {
  const a = await addAssignment(store, courseId, { title: "期中報告" });
  await addSteps(store, a, [{ title: "讀資料" }]);
  expect(await store.undo()).toBe("新增步驟：讀資料");
});

test("addSteps refuses 0 or 31 steps, an empty title and an unknown 作業", async () => {
  const a = await addAssignment(store, courseId, { title: "期中報告" });
  await expect(addSteps(store, a, [])).rejects.toThrow("輸入有誤");
  const many = Array.from({ length: 31 }, (_, i) => ({ title: `s${i}` }));
  await expect(addSteps(store, a, many)).rejects.toThrow("輸入有誤");
  await expect(addSteps(store, a, [{ title: " " }])).rejects.toThrow(
    "請輸入步驟名稱",
  );
  await expect(addSteps(store, "nope", [{ title: "x" }])).rejects.toThrow(
    "找不到這個作業",
  );
  expect(assignment(a).steps).toEqual([]);
});
