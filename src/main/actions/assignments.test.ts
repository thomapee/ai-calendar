import path from "node:path";
import type { Store } from "../store";
import {
  addAssignment,
  deleteAssignment,
  scheduleAssignment,
  updateAssignment,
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

test("scheduleAssignment makes a 讀書時段 linked to the 作業, an hour long without an end", async () => {
  const a = await addAssignment(store, courseId, { title: "報告" });
  const id = await scheduleAssignment(store, a, {
    date: "2026-11-25",
    start: "19:00",
  });
  expect(store.data.events.find((e) => e.id === id)).toMatchObject({
    title: "報告",
    date: "2026-11-25",
    start: "19:00",
    end: "20:00",
    repeat: null,
    courseId,
    assignmentId: a,
  });
  expect(await store.undo()).toBe("安排讀書時段：報告");
});

test("scheduleAssignment takes an end, stops at 23:59 and refuses an empty time", async () => {
  const a = await addAssignment(store, courseId, { title: "報告" });
  const e1 = await scheduleAssignment(store, a, {
    date: "2026-11-25",
    start: "14:00",
    end: "16:30",
  });
  const e2 = await scheduleAssignment(store, a, {
    date: "2026-11-25",
    start: "23:30",
  });
  const end = (id: string) => store.data.events.find((e) => e.id === id)!.end;
  expect(end(e1)).toBe("16:30");
  expect(end(e2)).toBe("23:59");
  await expect(
    scheduleAssignment(store, a, { date: "2026-11-25", start: "23:59" }),
  ).rejects.toThrow("結束時間要晚於開始時間");
  await expect(
    scheduleAssignment(store, "nope", { date: "2026-11-25", start: "10:00" }),
  ).rejects.toThrow("找不到這個作業");
});

test("deleting a 作業 removes its 讀書時段", async () => {
  const a = await addAssignment(store, courseId, { title: "報告" });
  await scheduleAssignment(store, a, { date: "2026-11-25", start: "14:00" });
  await deleteAssignment(store, a);
  expect(store.data.events).toEqual([]);
  expect(store.data.assignments).toEqual([]);
});

test("deleting a TronClass 作業 remembers it, so 重新整理作業 does not bring it back; 復原 forgets it", async () => {
  const a = await addAssignment(store, courseId, { title: "Lab 1" });
  await store.change("link", (d) => {
    d.assignments.find((x) => x.id === a)!.tronclassId = 401;
  });
  await deleteAssignment(store, a);
  expect(store.data.tronclassSync.deletedHomeworks).toEqual([401]);
  await store.undo();
  expect(store.data.tronclassSync.deletedHomeworks).toEqual([]);
});
