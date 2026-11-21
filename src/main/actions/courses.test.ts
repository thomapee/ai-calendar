import path from "node:path";
import type { Store } from "../store";
import { addClassTime, addCourse, deleteCourse, updateCourse } from "./courses";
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

test("default course colors differ until the palette runs out", async () => {
  const a = await addCourse(store, { name: "A" });
  const b = await addCourse(store, { name: "B" });
  expect(course(a).color).not.toBe(course(b).color);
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
  await updateCourse(store, id, { name: "微積分二", color: "#123456" });
  expect(course(id)).toMatchObject({ folder: abs, color: "#123456" });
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
