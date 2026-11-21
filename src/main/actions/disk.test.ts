import path from "node:path";
import type { Disk } from "../courses";
import type { Store } from "../store";
import {
  addAssignment,
  addStep,
  scheduleStep,
  updateAssignment,
} from "./assignments";
import { addClassTime, addCourse, updateCourse } from "./courses";
import { openTempStore } from "./test-helpers";

const ROOT = path.resolve("/ws");

function disk(
  entries: Record<string, string[]>,
  move?: Disk["move"],
): Disk & {
  moves: [string, string][];
} {
  const moves: [string, string][] = [];
  return {
    defaultRoot: ROOT,
    entries: (dir) => entries[dir] ?? [],
    move:
      move ??
      ((from, to) => {
        moves.push([from, to]);
        return Promise.resolve();
      }),
    moves,
  };
}

let store: Store;
beforeEach(async () => {
  store = await openTempStore();
});

test("a new course whose folder name is already on disk gets a number", async () => {
  const id = await addCourse(
    store,
    { name: "微積分" },
    disk({ [ROOT]: ["微積分"] }),
  );
  expect(store.data.courses.find((c) => c.id === id)!.folder).toBe(
    "微積分 (2)",
  );
});

test("renaming onto a folder already on disk picks a free name and moves the folder first", async () => {
  const id = await addCourse(store, { name: "線代" });
  // On disk: the 線代 folder, and a 微積分 folder left by a deleted course.
  const d = disk({ [ROOT]: ["微積分", "線代"] });
  await updateCourse(store, id, { name: "微積分" }, d);
  expect(store.data.courses[0]!.folder).toBe("微積分 (2)");
  expect(d.moves).toEqual([
    [path.join(ROOT, "線代"), path.join(ROOT, "微積分 (2)")],
  ]);
});

test("a rename Windows refuses leaves the course as it was", async () => {
  const busy = disk({}, () =>
    Promise.reject(Object.assign(new Error("busy"), { code: "EBUSY" })),
  );
  const id = await addCourse(store, { name: "微積分" });
  await expect(updateCourse(store, id, { name: "數學" }, busy)).rejects.toThrow(
    "資料夾裡有檔案正在使用，請先關閉再改名",
  );
  expect(store.data.courses[0]).toMatchObject({
    name: "微積分",
    folder: "微積分",
  });
});

test("a new 作業 whose folder is already on disk gets a number", async () => {
  const c = await addCourse(store, { name: "微積分" });
  const d = disk({ [path.join(ROOT, "微積分", "作業")]: ["報告"] });
  const a = await addAssignment(store, c, { title: "報告" }, d);
  expect(store.data.assignments.find((x) => x.id === a)!.folder).toBe(
    path.join("作業", "報告 (2)"),
  );
});

test("renaming a course or 作業 renames the week blocks made from it", async () => {
  const c = await addCourse(store, { name: "微積分" });
  await addClassTime(store, c, {
    date: "2026-11-23",
    start: "10:10",
    end: "12:00",
  });
  const a = await addAssignment(store, c, { title: "報告" });
  const s = await addStep(store, a, { title: "找資料" });
  await scheduleStep(store, s, { date: "2026-11-25", start: "14:00" });

  await updateCourse(store, c, { name: "微積分一" });
  await updateAssignment(store, a, { title: "期中報告" });
  expect(store.data.events.map((e) => e.title)).toEqual([
    "微積分一",
    "期中報告：找資料",
  ]);
});
