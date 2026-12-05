import path from "node:path";
import type { Disk } from "../courses";
import type { Store } from "../store";
import { addAssignment, updateAssignment } from "./assignments";
import { addClassTimes, addCourse, updateCourse } from "./courses";
import { openTempStore, schedule } from "./test-helpers";

const ROOT = path.resolve("/ws");

function disk(entries: Record<string, string[]>): Disk {
  return { defaultRoot: ROOT, entries: (dir) => entries[dir] ?? [] };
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

test("renaming onto a folder already on disk picks a free name", async () => {
  const id = await addCourse(store, { name: "線代" });
  // On disk: the 線代 folder, and a 微積分 folder left by a deleted course.
  await updateCourse(
    store,
    id,
    { name: "微積分" },
    disk({ [ROOT]: ["微積分", "線代"] }),
  );
  expect(store.data.courses[0]!.folder).toBe("微積分 (2)");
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
  await addClassTimes(store, c, [
    {
      date: "2026-11-23",
      start: "10:10",
      end: "12:00",
    },
  ]);
  const a = await addAssignment(store, c, { title: "報告" });
  await schedule(store, a, { date: "2026-11-25", start: "14:00" });

  await updateCourse(store, c, { name: "微積分一" });
  await updateAssignment(store, a, { title: "期中報告" });
  expect(store.data.events.map((e) => e.title)).toEqual([
    "微積分一",
    "期中報告",
  ]);
});
