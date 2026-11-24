import path from "node:path";
import { PALETTE } from "../../shared/palette";
import type { Store } from "../store";
import {
  addClassTime,
  addClassTimes,
  addCourse,
  deleteCourse,
  updateCourse,
} from "./courses";
import { input, openTempStore } from "./test-helpers";

let store: Store;
beforeEach(async () => {
  store = await openTempStore();
});

const course = (id: string) => store.data.courses.find((c) => c.id === id)!;

test("addCourse stores the name, a folder named after it and a default color", async () => {
  const id = await addCourse(store, { name: " 微積分 " });
  expect(course(id)).toMatchObject({ name: "微積分", folder: "微積分" });
  expect(course(id).color).toMatch(/^#[0-9a-f]{6}$/);
});

test("a new course gets the first palette colour no course uses, cycling when all are used", async () => {
  const ids: string[] = [];
  for (let i = 0; i < PALETTE.length; i++)
    ids.push(await addCourse(store, { name: `課${i}` }));
  expect(ids.map((id) => course(id).color)).toEqual([...PALETTE]);
  const again = await addCourse(store, { name: "再一門" });
  expect(course(again).color).toBe(PALETTE[0]);
});

test("addCourse and updateCourse ignore a colour key", async () => {
  const id = await addCourse(store, {
    name: "微積分",
    color: "#123456",
  } as { name: string });
  const color = course(id).color;
  expect(color).not.toBe("#123456");
  await updateCourse(store, id, { color: "#123456" } as unknown as {
    name: string;
  });
  expect(course(id).color).toBe(color);
});

test("addCourse refuses an empty or taken name", async () => {
  await expect(addCourse(store, { name: "  " })).rejects.toThrow(
    "請輸入課程名稱",
  );
  await addCourse(store, { name: "微積分" });
  await expect(addCourse(store, { name: "微積分" })).rejects.toThrow(
    "已有同名課程",
  );
});

test("names that clean to the same folder get distinct folders", async () => {
  const a = await addCourse(store, { name: "a/b" });
  const b = await addCourse(store, { name: "a_b" });
  expect(course(a).folder).toBe("a_b");
  expect(course(b).folder).toBe("a_b (2)");
});

test("renaming a course renames its folder", async () => {
  const id = await addCourse(store, { name: "微積分" });
  await updateCourse(store, id, { name: "微積分二" });
  expect(course(id)).toMatchObject({ name: "微積分二", folder: "微積分二" });
});

test("a course with a relinked absolute folder keeps it on rename", async () => {
  const id = await addCourse(store, { name: "微積分" });
  const abs = path.resolve("/D/課業/微積分");
  await store.change("relink", (d) => {
    d.courses[0]!.folder = abs;
  });
  await updateCourse(store, id, { name: "微積分二" });
  expect(course(id)).toMatchObject({ folder: abs });
});

test("updateCourse refuses a name another course has", async () => {
  await addCourse(store, { name: "A" });
  const b = await addCourse(store, { name: "B" });
  await expect(updateCourse(store, b, { name: "A" })).rejects.toThrow(
    "已有同名課程",
  );
  await expect(updateCourse(store, "nope", { name: "C" })).rejects.toThrow(
    "找不到這個課程",
  );
});

test("addClassTime adds a weekly 行程 with the course name and the 課程 類別", async () => {
  const id = await addCourse(store, { name: "微積分" });
  await addClassTime(store, id, {
    date: "2026-11-23",
    start: "10:10",
    end: "12:00",
  });
  const e = store.data.events.at(-1)!;
  const category = store.data.categories.find((c) => c.name === "課程")!;
  expect(e).toMatchObject({
    title: "微積分",
    courseId: id,
    categoryId: category.id,
    date: "2026-11-23",
    start: "10:10",
    end: "12:00",
    repeat: { until: null, skip: [] },
  });
});

test("addClassTime refuses an end before the start", async () => {
  const id = await addCourse(store, { name: "微積分" });
  await expect(
    addClassTime(store, id, {
      date: "2026-11-23",
      start: "12:00",
      end: "10:00",
    }),
  ).rejects.toThrow("結束時間要晚於開始時間");
});

test("deleting a course removes its 作業 and 行程 in one undoable step", async () => {
  const id = await addCourse(store, { name: "微積分" });
  await addClassTime(store, id, {
    date: "2026-11-23",
    start: "10:10",
    end: "12:00",
  });
  await store.change("seed", (d) => {
    d.assignments.push({
      id: "a1",
      courseId: id,
      title: "期中報告",
      due: null,
      description: "",
      status: "未完成",
      folder: "作業\\期中報告",
      steps: [{ id: "s1", title: "找資料", minutes: 60, done: false }],
    });
    d.events.push(
      {
        ...input,
        id: "step",
        repeat: null,
        courseId: id,
        assignmentId: "a1",
        stepId: "s1",
      },
      {
        ...input,
        id: "other",
        repeat: null,
        courseId: null,
        assignmentId: null,
        stepId: null,
      },
    );
  });

  await deleteCourse(store, id);
  expect(store.data.courses).toEqual([]);
  expect(store.data.assignments).toEqual([]);
  expect(store.data.events.map((e) => e.id)).toEqual(["other"]);

  await store.undo();
  expect(store.data.courses).toHaveLength(1);
  expect(store.data.assignments).toHaveLength(1);
  expect(store.data.events).toHaveLength(3);
});

test("addCourse with class times adds them as part of the same undo entry", async () => {
  const id = await addCourse(store, {
    name: "國文(一)",
    classTimes: [
      { date: "2026-11-23", start: "10:10", end: "12:00" },
      { date: "2026-11-25", start: "13:00", end: "14:50" },
    ],
  });
  const events = store.data.events.filter((e) => e.courseId === id);
  expect(events.map((e) => e.date)).toEqual(["2026-11-23", "2026-11-25"]);
  expect(events[0]).toMatchObject({
    title: "國文(一)",
    repeat: { until: null, skip: [] },
  });
  expect(await store.undo()).toBe("新增課程：國文(一)");
  expect(store.data.courses).toEqual([]);
  expect(store.data.events).toEqual([]);
});

test("addCourse with a bad class time adds nothing", async () => {
  await expect(
    addCourse(store, {
      name: "國文",
      classTimes: [{ date: "2026-11-23", start: "12:00", end: "10:00" }],
    }),
  ).rejects.toThrow("結束時間要晚於開始時間");
  expect(store.data.courses).toEqual([]);
});

test("addClassTimes adds several weekly times to a course as one undo entry", async () => {
  const id = await addCourse(store, { name: "微積分" });
  const ids = await addClassTimes(store, id, [
    { date: "2026-11-23", start: "10:10", end: "12:00" },
    { date: "2026-11-26", start: "10:10", end: "12:00" },
  ]);
  expect(ids).toHaveLength(2);
  expect(store.data.events).toHaveLength(2);
  expect(await store.undo()).toBe("新增 2 個上課時間：微積分");
  expect(store.data.events).toEqual([]);
});

test("updateCourse with class times renames and adds them as one undo entry", async () => {
  const id = await addCourse(store, { name: "微積分" });
  await updateCourse(store, id, {
    name: "微積分(二)",
    classTimes: [{ date: "2026-11-23", start: "10:10", end: "12:00" }],
  });
  expect(store.data.events.map((e) => e.title)).toEqual(["微積分(二)"]);
  await store.undo();
  expect(store.data.courses[0]!.name).toBe("微積分");
  expect(store.data.events).toEqual([]);
});
