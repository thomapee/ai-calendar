import type { Store } from "../store";
import {
  addAssignment,
  deleteAssignments,
  updateAssignment,
} from "./assignments";
import {
  addClassTimes,
  addCourse,
  deleteCourses,
  updateCourse,
} from "./courses";
import { updateEvent } from "./events";
import {
  addEvent,
  deleteEvent,
  input,
  openTempStore,
  schedule,
} from "./test-helpers";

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

test("two updates to one 行程 back to back both survive", async () => {
  const e = await addEvent(store, input);
  await Promise.all([
    updateEvent(store, e, { notes: "n" }, { mode: "all" }),
    updateEvent(store, e, { title: "t" }, { mode: "all" }),
  ]);
  expect(store.data.events[0]).toMatchObject({ notes: "n", title: "t" });
});

test("acting on something a queued change deleted is a 找不到, not a TypeError", async () => {
  const c = await addCourse(store, { name: "微積分" });
  const a = await addAssignment(store, c, { title: "報告" });
  const e = await addEvent(store, input);

  const gone = (p: Promise<unknown>, msg: string) =>
    expect(p).rejects.toMatchObject({ name: "ActionError", message: msg });
  const sched = { date: "2026-11-25", start: "10:00" };
  const class1 = { date: "2026-11-23", start: "10:00", end: "11:00" };

  const d2 = deleteAssignments(store, [a]);
  const r2 = [
    gone(updateAssignment(store, a, { title: "新" }), "找不到這個作業"),
    gone(schedule(store, a, sched), "找不到這個作業"),
    gone(deleteAssignments(store, [a]), "找不到這個作業"),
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

  const d5 = deleteCourses(store, [c]);
  const r5 = [
    gone(updateCourse(store, c, { name: "x" }), "找不到這個課程"),
    gone(addAssignment(store, c, { title: "x" }), "找不到這個課程"),
    gone(addClassTimes(store, c, [class1]), "找不到這個課程"),
    gone(deleteCourses(store, [c]), "找不到這個課程"),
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
  await schedule(store, a, { date: "2026-11-25", start: "14:00" });
  const rename = updateAssignment(store, a, { title: "期中報告" });
  await ticks(); // the rename's change is queued, its save not finished
  await Promise.all([rename, updateAssignment(store, a, { status: "已繳交" })]);
  expect(store.data.assignments[0]).toMatchObject({
    title: "期中報告",
    status: "已繳交",
  });
  expect(store.data.events[0]!.title).toBe("期中報告");
});

test("a patch without a name queued behind a 課程 rename keeps the new name", async () => {
  const c = await addCourse(store, { name: "微積分" });
  await addClassTimes(store, c, [
    {
      date: "2026-11-23",
      start: "10:00",
      end: "11:00",
    },
  ]);
  const rename = updateCourse(store, c, { name: "微積分二" });
  await ticks();
  await Promise.all([rename, updateCourse(store, c, {})]);
  expect(store.data.courses[0]!.name).toBe("微積分二");
  expect(store.data.events[0]!.title).toBe("微積分二");
});
