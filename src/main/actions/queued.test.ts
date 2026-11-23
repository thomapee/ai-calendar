import path from "node:path";
import type { Disk } from "../courses";
import type { Changes, Store } from "../store";
import {
  addAssignment,
  addStep,
  deleteAssignment,
  deleteStep,
  scheduleStep,
  updateAssignment,
  updateStep,
} from "./assignments";
import { addCategory, deleteCategory, updateCategory } from "./categories";
import { addClassTime, addCourse, deleteCourse, updateCourse } from "./courses";
import { addEvent, deleteEvent, updateEvent } from "./events";
import { input, openTempStore } from "./test-helpers";
import { relinkFolder } from "./workspace";

let store: Store;
beforeEach(async () => {
  store = await openTempStore();
});

test("two updates to one 作業 issued back to back both survive", async () => {
  const c = await addCourse(store, { name: "微積分" });
  const a = await addAssignment(store, c, { title: "報告" });
  await Promise.all([
    updateAssignment(store, a, { description: "寫三頁" }),
    updateAssignment(store, a, { status: "已繳交" }),
  ]);
  expect(store.data.assignments[0]).toMatchObject({
    description: "寫三頁",
    status: "已繳交",
  });
});

test("two updates to one 步驟 or 行程 back to back both survive", async () => {
  const c = await addCourse(store, { name: "微積分" });
  const a = await addAssignment(store, c, { title: "報告" });
  const s = await addStep(store, a, { title: "找資料" });
  await Promise.all([
    updateStep(store, s, { minutes: 30 }),
    updateStep(store, s, { done: true }),
  ]);
  expect(store.data.assignments[0]!.steps[0]).toMatchObject({
    minutes: 30,
    done: true,
  });
  const e = await addEvent(store, input);
  await Promise.all([
    updateEvent(store, e, { notes: "n" }, { mode: "all" }),
    updateEvent(store, e, { title: "t" }, { mode: "all" }),
  ]);
  expect(store.data.events[0]).toMatchObject({ notes: "n", title: "t" });
});

test("steps added back to back are all kept", async () => {
  const c = await addCourse(store, { name: "微積分" });
  const a = await addAssignment(store, c, { title: "報告" });
  await Promise.all([
    addStep(store, a, { title: "一" }),
    addStep(store, a, { title: "二" }),
  ]);
  expect(store.data.assignments[0]!.steps.map((s) => s.title)).toEqual([
    "一",
    "二",
  ]);
});

test("acting on something a queued change deleted is a 找不到, not a TypeError", async () => {
  const c = await addCourse(store, { name: "微積分" });
  const a = await addAssignment(store, c, { title: "報告" });
  const s = await addStep(store, a, { title: "找資料" });
  const e = await addEvent(store, input);
  const cat = await addCategory(store, { name: "新" });

  const gone = (p: Promise<unknown>, msg: string) =>
    expect(p).rejects.toMatchObject({ name: "ActionError", message: msg });
  const sched = { date: "2026-11-25", start: "10:00" };
  const class1 = { date: "2026-11-23", start: "10:00", end: "11:00" };
  const away = path.resolve("/x");

  const d1 = deleteStep(store, s);
  const r1 = [
    gone(updateStep(store, s, { done: true }), "找不到這個步驟"),
    gone(scheduleStep(store, s, sched), "找不到這個步驟"),
    gone(deleteStep(store, s), "找不到這個步驟"),
  ];
  await d1;
  await Promise.all(r1);

  const d2 = deleteAssignment(store, a);
  const r2 = [
    gone(updateAssignment(store, a, { title: "新" }), "找不到這個作業"),
    gone(addStep(store, a, { title: "x" }), "找不到這個作業"),
    gone(deleteAssignment(store, a), "找不到這個作業"),
    gone(relinkFolder(store, "作業", a, away), "找不到這個作業"),
  ];
  await d2;
  await Promise.all(r2);

  const d3 = deleteEvent(store, e, { mode: "all" });
  const r3 = [
    gone(
      updateEvent(store, e, { title: "x" }, { mode: "all" }),
      "找不到這個行程",
    ),
    gone(deleteEvent(store, e, { mode: "all" }), "找不到這個行程"),
  ];
  await d3;
  await Promise.all(r3);

  const d4 = deleteCategory(store, cat);
  const r4 = [
    gone(updateCategory(store, cat, { name: "x" }), "找不到這個類別"),
    gone(deleteCategory(store, cat), "找不到這個類別"),
  ];
  await d4;
  await Promise.all(r4);

  const d5 = deleteCourse(store, c);
  const r5 = [
    gone(updateCourse(store, c, { name: "x" }), "找不到這個課程"),
    gone(addAssignment(store, c, { title: "x" }), "找不到這個課程"),
    gone(addClassTime(store, c, class1), "找不到這個課程"),
    gone(deleteCourse(store, c), "找不到這個課程"),
    gone(relinkFolder(store, "課程", c, away), "找不到這個課程"),
  ];
  await d5;
  await Promise.all(r5);
});

test("two courses with one name added back to back: the second is refused", async () => {
  const results = await Promise.allSettled([
    addCourse(store, { name: "微積分" }),
    addCourse(store, { name: "微積分" }),
  ]);
  expect(results.map((r) => r.status)).toEqual(["fulfilled", "rejected"]);
  expect(store.data.courses).toHaveLength(1);
});

describe("a failed save after a folder rename", () => {
  const ROOT = path.resolve("/ws");

  function failing(real: Store): Changes {
    return {
      get data() {
        return real.data;
      },
      change: () => Promise.reject(new Error("disk full")),
    } as Changes;
  }

  function disk(): Disk & { moves: [string, string][] } {
    const moves: [string, string][] = [];
    return {
      defaultRoot: ROOT,
      entries: () => [],
      move: (from, to) => {
        moves.push([from, to]);
        return Promise.resolve();
      },
      moves,
    };
  }

  test("a 課程 folder is renamed back", async () => {
    const id = await addCourse(store, { name: "線代" });
    const d = disk();
    await expect(
      updateCourse(failing(store), id, { name: "微積分" }, d),
    ).rejects.toThrow("disk full");
    expect(d.moves).toEqual([
      [path.join(ROOT, "線代"), path.join(ROOT, "微積分")],
      [path.join(ROOT, "微積分"), path.join(ROOT, "線代")],
    ]);
  });

  test("a 作業 folder is renamed back", async () => {
    const c = await addCourse(store, { name: "微積分" });
    const id = await addAssignment(store, c, { title: "報告" });
    const d = disk();
    await expect(
      updateAssignment(failing(store), id, { title: "期中報告" }, d),
    ).rejects.toThrow("disk full");
    expect(d.moves).toHaveLength(2);
    expect(d.moves[1]).toEqual([d.moves[0]![1], d.moves[0]![0]]);
  });

  test("renaming a 課程 deleted meanwhile moves the folder back too", async () => {
    const id = await addCourse(store, { name: "線代" });
    const d = disk();
    const rename = updateCourse(store, id, { name: "微積分" }, d);
    const del = deleteCourse(store, id);
    await expect(rename).rejects.toThrow("找不到這個課程");
    await del;
    expect(d.moves).toHaveLength(2);
  });

  test("a failed move back is logged, and the original error stands", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const id = await addCourse(store, { name: "線代" });
    let n = 0;
    const d: Disk = {
      defaultRoot: ROOT,
      entries: () => [],
      move: () =>
        ++n === 1 ? Promise.resolve() : Promise.reject(new Error("busy")),
    };
    await expect(
      updateCourse(failing(store), id, { name: "微積分" }, d),
    ).rejects.toThrow("disk full");
    expect(log).toHaveBeenCalled();
    log.mockRestore();
  });
});

test("renaming a 步驟 renames its scheduled 行程", async () => {
  const c = await addCourse(store, { name: "微積分" });
  const a = await addAssignment(store, c, { title: "報告" });
  const s = await addStep(store, a, { title: "找資料" });
  const other = await addStep(store, a, { title: "寫稿" });
  await scheduleStep(store, s, { date: "2026-11-25", start: "14:00" });
  await scheduleStep(store, other, { date: "2026-11-26", start: "14:00" });
  await updateStep(store, s, { title: "找文獻" });
  expect(store.data.events.map((e) => e.title)).toEqual([
    "報告：找文獻",
    "報告：寫稿",
  ]);
  await updateStep(store, s, { done: true });
  expect(store.data.events[0]!.title).toBe("報告：找文獻");
});

test("updateEvent returns the new id for a split occurrence, else the edited id", async () => {
  const e = await addEvent(store, { ...input, repeat: { until: null } });
  const split = await updateEvent(
    store,
    e,
    { title: "只這次" },
    { mode: "single", occurrenceDate: "2026-11-25" },
  );
  expect(split).not.toBe(e);
  expect(store.data.events.find((x) => x.id === split)!.title).toBe("只這次");
  expect(await updateEvent(store, e, { notes: "n" }, { mode: "all" })).toBe(e);
});

/** Lets queued microtasks run, but no file I/O finish. */
async function ticks(): Promise<void> {
  for (let i = 0; i < 20; i++) await Promise.resolve();
}

test("a status-only update queued behind a rename keeps the new title and 行程 names", async () => {
  const c = await addCourse(store, { name: "微積分" });
  const a = await addAssignment(store, c, { title: "報告" });
  const s = await addStep(store, a, { title: "找資料" });
  await scheduleStep(store, s, { date: "2026-11-25", start: "14:00" });
  const rename = updateAssignment(store, a, { title: "期中報告" });
  await ticks(); // the rename's change is queued, its save not finished
  await Promise.all([rename, updateAssignment(store, a, { status: "已繳交" })]);
  expect(store.data.assignments[0]).toMatchObject({
    title: "期中報告",
    status: "已繳交",
  });
  expect(store.data.events[0]!.title).toBe("期中報告：找資料");
});

test("a patch without a name queued behind a 課程 rename keeps the new name", async () => {
  const c = await addCourse(store, { name: "微積分" });
  await addClassTime(store, c, {
    date: "2026-11-23",
    start: "10:00",
    end: "11:00",
  });
  const rename = updateCourse(store, c, { name: "微積分二" });
  await ticks();
  await Promise.all([rename, updateCourse(store, c, {})]);
  expect(store.data.courses[0]!.name).toBe("微積分二");
  expect(store.data.events[0]!.title).toBe("微積分二");
});
