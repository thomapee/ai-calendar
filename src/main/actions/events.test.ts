import type { Store } from "../store";
import { ActionError, addEvents, deleteEvents, updateEvent } from "./index";
import { addEvent, deleteEvent, input, openTempStore } from "./test-helpers";

let store: Store;
beforeEach(async () => {
  store = await openTempStore();
});

const weekly = { ...input, date: "2026-09-08", repeat: { until: null } };

test("addEvent refuses an empty title or an end not after start", async () => {
  await expect(addEvent(store, { ...input, title: " " })).rejects.toThrow(
    "請輸入標題",
  );
  await expect(
    addEvent(store, { ...input, start: "14:00", end: "14:00" }),
  ).rejects.toThrow("結束時間要晚於開始時間");
  expect(store.data.events).toEqual([]);
});

test("addEvent refuses malformed input and an end date before the start", async () => {
  await expect(
    addEvent(store, { ...input, start: "25:00" }),
  ).rejects.toBeInstanceOf(ActionError);
  await expect(
    addEvent(store, { ...weekly, repeat: { until: "2026-09-01" } }),
  ).rejects.toThrow("重複結束日期不能早於開始日期");
});

test("addEvent trims the title, stores the repeat and labels the undo entry", async () => {
  const id = await addEvent(store, { ...weekly, title: " 打工 " });
  expect(store.data.events[0]).toMatchObject({
    id,
    title: "打工",
    repeat: { until: null, skip: [] },
    courseId: null,
  });
  expect(await store.undo()).toBe("新增行程：打工");
});

test("deleteEvent single skips one date; all removes the series", async () => {
  const id = await addEvent(store, weekly);
  await deleteEvent(store, id, {
    mode: "single",
    occurrenceDate: "2026-11-17",
  });
  expect(store.data.events[0]!.repeat!.skip).toEqual(["2026-11-17"]);
  await deleteEvent(store, id, { mode: "all" });
  expect(store.data.events).toEqual([]);
  expect(await store.undo()).toBe("刪除行程：讀書");
});

test("an occurrence the series does not have is refused; a patch key sent as undefined changes nothing", async () => {
  const id = await addEvent(store, weekly);
  for (const occurrenceDate of ["2026-11-18", "2026-09-01"])
    await expect(
      deleteEvent(store, id, { mode: "single", occurrenceDate }),
    ).rejects.toThrow("這天沒有這個行程");
  await updateEvent(
    store,
    id,
    { start: undefined, title: "複習" },
    { mode: "all" },
  );
  expect(store.data.events[0]).toMatchObject({ start: "14:00", title: "複習" });
});

test("deleteEvent single on a one-off removes it", async () => {
  const id = await addEvent(store, input);
  await deleteEvent(store, id, { mode: "single", occurrenceDate: input.date });
  expect(store.data.events).toEqual([]);
});

test("updateEvent single on a repeat splits it; on a one-off it edits in place", async () => {
  const id = await addEvent(store, weekly);
  await updateEvent(
    store,
    id,
    { start: "15:00", end: "17:00" },
    { mode: "single", occurrenceDate: "2026-11-17" },
  );
  expect(store.data.events).toHaveLength(2);
  const [series, single] = store.data.events;
  expect(series).toMatchObject({ id, start: "14:00" });
  expect(series!.repeat!.skip).toEqual(["2026-11-17"]);
  expect(single).toMatchObject({
    date: "2026-11-17",
    start: "15:00",
    repeat: null,
  });
  expect(single!.id).not.toBe(id);

  await updateEvent(store, single!.id, { title: "讀書會" }, { mode: "all" });
  expect(store.data.events).toHaveLength(2);
  expect(store.data.events[1]).toMatchObject({
    id: single!.id,
    title: "讀書會",
  });
});

test("updateEvent all keeps the series' skipped dates and can end the repeat", async () => {
  const id = await addEvent(store, weekly);
  await deleteEvent(store, id, {
    mode: "single",
    occurrenceDate: "2026-11-17",
  });
  await updateEvent(
    store,
    id,
    { repeat: { until: "2026-12-31" } },
    { mode: "all" },
  );
  expect(store.data.events[0]!.repeat).toEqual({
    until: "2026-12-31",
    skip: ["2026-11-17"],
  });
  await updateEvent(store, id, { repeat: null }, { mode: "all" });
  expect(store.data.events[0]!.repeat).toBeNull();
});

test("updateEvent validates the merged result and refuses an unknown id", async () => {
  const id = await addEvent(store, input);
  await expect(
    updateEvent(store, id, { end: "13:00" }, { mode: "all" }),
  ).rejects.toThrow("結束時間要晚於開始時間");
  await expect(
    updateEvent(store, "nope", { title: "x" }, { mode: "all" }),
  ).rejects.toThrow("找不到這個行程");
});

test("moving a series to another weekday with 全部 moves its skipped dates too", async () => {
  const id = await addEvent(store, weekly); // Tuesday 2026-09-08
  await deleteEvent(store, id, {
    mode: "single",
    occurrenceDate: "2026-11-17",
  });
  await updateEvent(store, id, { date: "2026-09-09" }, { mode: "all" });
  expect(store.data.events[0]!.repeat!.skip).toEqual(["2026-11-18"]);
});

test("addEvents adds several 行程 as one undo entry and returns their ids", async () => {
  const ids = await addEvents(store, [
    { ...input, title: "甲" },
    { ...input, title: "乙", date: "2026-11-19" },
  ]);
  expect(ids).toHaveLength(2);
  expect(store.data.events.map((e) => e.title)).toEqual(["甲", "乙"]);
  expect(await store.undo()).toBe("新增 2 個行程");
  expect(store.data.events).toEqual([]);
});

test("addEvents with one 行程 is labelled like addEvent", async () => {
  await addEvents(store, [{ ...input, title: "甲" }]);
  expect(await store.undo()).toBe("新增行程：甲");
});

test("addEvents changes nothing when one of them is refused", async () => {
  await expect(
    addEvents(store, [
      { ...input, title: "甲" },
      { ...input, end: "13:00" },
    ]),
  ).rejects.toThrow("結束時間要晚於開始時間");
  expect(store.data.events).toEqual([]);
  await expect(addEvents(store, [])).rejects.toBeInstanceOf(ActionError);
});

test("deleteEvents removes several and skips dates as one undo entry", async () => {
  const a = await addEvent(store, { ...input, title: "甲" });
  const b = await addEvent(store, weekly);
  await deleteEvents(store, [
    { id: a, scope: { mode: "all" } },
    { id: b, scope: { mode: "single", occurrenceDate: "2026-09-15" } },
    { id: b, scope: { mode: "single", occurrenceDate: "2026-09-22" } },
  ]);
  expect(store.data.events).toHaveLength(1);
  expect(store.data.events[0]!.repeat!.skip).toEqual([
    "2026-09-15",
    "2026-09-22",
  ]);
  expect(await store.undo()).toBe("刪除 3 個行程");
  expect(store.data.events).toHaveLength(2);
});

test("deleteEvents changes nothing when one id is unknown", async () => {
  const a = await addEvent(store, { ...input, title: "甲" });
  await expect(
    deleteEvents(store, [
      { id: a, scope: { mode: "all" } },
      { id: "nope", scope: { mode: "all" } },
    ]),
  ).rejects.toThrow("找不到這個行程");
  expect(store.data.events).toHaveLength(1);
});

test("a series moved to another day keeps all its weeks; a last date given with it is kept", async () => {
  const store = await openTempStore();
  const id = await addEvent(store, {
    ...weekly,
    repeat: { until: "2026-09-22" },
  });
  await updateEvent(store, id, { date: "2026-09-09" }, { mode: "all" });
  expect(store.data.events[0]).toMatchObject({
    date: "2026-09-09",
    repeat: { until: "2026-09-23" },
  });
  await updateEvent(
    store,
    id,
    { date: "2026-09-10", repeat: { until: "2026-12-31" } },
    { mode: "all" },
  );
  expect(store.data.events[0]!.repeat!.until).toBe("2026-12-31");
});
