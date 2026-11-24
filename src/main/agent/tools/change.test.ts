import { mkdtemp } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fauxToolCall } from "@earendil-works/pi-ai/providers/faux";
import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
import { addAssignment, addCourse, addEvent, addSteps } from "../../actions";
import { input, openTempStore } from "../../actions/test-helpers";
import { realDisk } from "../../courses";
import type { Store } from "../../store";
import { appTools } from ".";
import { runTools } from "./test-run";

let store: Store;
let tools: ToolDefinition[];
beforeEach(async () => {
  store = await openTempStore();
  const root = await mkdtemp(path.join(os.tmpdir(), "ws-"));
  tools = appTools({ store, disk: realDisk(root) });
});

/** Runs a tool the way Pi does and returns its text; a throw is the tool error. */
async function call(name: string, args: unknown): Promise<string> {
  const tool = tools.find((t) => t.name === name)!;
  const result = await tool.execute(
    "call-1",
    args,
    undefined,
    undefined,
    undefined as never,
  );
  return result.content.map((c) => (c.type === "text" ? c.text : "")).join("");
}

const repeating = () =>
  addEvent(store, { ...input, title: "社團", repeat: { until: null } });

test("every tool in the plan exists", () => {
  expect(tools.map((t) => t.name).sort()).toEqual(
    [
      "read_calendar",
      "read_courses",
      "read_course",
      "add_event",
      "update_event",
      "delete_event",
      "add_course",
      "update_course",
      "delete_course",
      "add_assignment",
      "update_assignment",
      "delete_assignment",
      "add_steps",
      "update_step",
      "delete_step",
      "schedule_step",
    ].sort(),
  );
});

test("add_event adds a 行程, names it and its id, and undoes as the AI's", async () => {
  const text = await call("add_event", {
    events: [
      { title: "打工", date: "2026-11-25", start: "14:00", end: "16:00" },
    ],
  });
  const event = store.data.events[0]!;
  expect(event).toMatchObject({ title: "打工", repeat: null, notes: "" });
  expect(text).toBe(
    `已新增行程「打工」2026-11-25（三）14:00–16:00（id: ${event.id}）`,
  );
  expect(await store.undo()).toBe("AI 新增行程：打工");
  expect(store.data.events).toEqual([]);
});

test("add_event adds a batch as one AI undo entry, with ids for each", async () => {
  const text = await call("add_event", {
    events: [
      { title: "國文", date: "2026-11-23", start: "10:00", end: "12:00" },
      {
        title: "社團",
        date: "2026-11-24",
        start: "18:00",
        end: "20:00",
        repeat: { until: "2026-12-29" },
      },
      { title: "打工", date: "2026-11-25", start: "14:00", end: "16:00" },
    ],
  });
  expect(store.data.events.map((e) => e.title)).toEqual([
    "國文",
    "社團",
    "打工",
  ]);
  expect(store.data.events[1]!.repeat).toEqual({
    until: "2026-12-29",
    skip: [],
  });
  expect(text.split("\n")[0]).toBe("已新增 3 個行程：");
  for (const e of store.data.events) expect(text).toContain(e.id);
  expect(await store.undo()).toBe("AI 新增 3 個行程");
  expect(store.data.events).toEqual([]);
});

test("add_event passes an action refusal on as the tool error and adds none of the batch", async () => {
  await expect(
    call("add_event", {
      events: [
        { title: "好", date: "2026-11-25", start: "10:00", end: "11:00" },
        { title: "打工", date: "2026-11-25", start: "16:00", end: "14:00" },
      ],
    }),
  ).rejects.toThrow("結束時間要晚於開始時間");
  expect(store.data.events).toEqual([]);
});

test("update_event single on a repeating 行程 without a date is refused and changes nothing", async () => {
  const id = await repeating();
  const before = structuredClone(store.data);
  await expect(
    call("update_event", { id, scope: "single", start: "15:00" }),
  ).rejects.toThrow("只改這次需要指定日期");
  expect(store.data).toEqual(before);
});

test("update_event single with a date skips it in the series and adds a one-off copy", async () => {
  const id = await repeating();
  const text = await call("update_event", {
    id,
    scope: "single",
    occurrenceDate: "2026-11-25",
    date: "2026-11-26",
    start: "15:00",
    end: "17:00",
  });
  const series = store.data.events.find((e) => e.id === id)!;
  expect(series.repeat?.skip).toEqual(["2026-11-25"]);
  const copy = store.data.events.find((e) => e.id !== id)!;
  expect(copy).toMatchObject({
    date: "2026-11-26",
    start: "15:00",
    end: "17:00",
    repeat: null,
  });
  expect(text).toContain(copy.id);
  expect(await store.undo()).toBe("AI 修改行程：社團");
});

test("update_event all changes the whole series", async () => {
  const id = await repeating();
  await call("update_event", { id, scope: "all", title: "讀書會" });
  expect(store.data.events).toHaveLength(1);
  expect(store.data.events[0]!.title).toBe("讀書會");
});

test("delete_event with a date skips it; without one it removes the 行程", async () => {
  const id = await repeating();
  await call("delete_event", {
    items: [{ id, occurrenceDate: "2026-11-25" }],
  });
  expect(store.data.events[0]!.repeat?.skip).toEqual(["2026-11-25"]);
  const text = await call("delete_event", { items: [{ id }] });
  expect(text).toContain("「社團」");
  expect(store.data.events).toEqual([]);
  expect(await store.undo()).toBe("AI 刪除行程：社團");
});

test("delete_event removes several 行程 as one AI undo entry", async () => {
  const a = await repeating();
  const b = await addEvent(store, { ...input, title: "讀書" });
  await call("delete_event", {
    items: [{ id: a, occurrenceDate: "2026-11-25" }, { id: b }],
  });
  expect(store.data.events).toHaveLength(1);
  expect(await store.undo()).toBe("AI 刪除 2 個行程");
  expect(store.data.events).toHaveLength(2);
});

test("add_course takes its class times, and update_course adds more", async () => {
  const text = await call("add_course", {
    name: "國文(一)",
    classTimes: [
      { date: "2026-11-23", start: "10:00", end: "12:00" },
      { date: "2026-11-25", start: "13:00", end: "15:00" },
    ],
  });
  const course = store.data.courses[0]!;
  expect(text).toContain("2 個上課時間");
  expect(
    store.data.events.filter((e) => e.courseId === course.id),
  ).toHaveLength(2);
  await call("update_course", {
    id: course.id,
    classTimes: [{ date: "2026-11-27", start: "08:00", end: "10:00" }],
  });
  expect(store.data.events).toHaveLength(3);
  expect(await store.undo()).toBe("AI 新增上課時間：國文(一)");
  await expect(call("update_course", { id: course.id })).rejects.toThrow(
    "輸入有誤",
  );
});

test("course tools add, change and delete a 課程", async () => {
  const text = await call("add_course", { name: "統計學" });
  const course = store.data.courses[0]!;
  expect(text).toContain(course.id);
  expect(course.folder).toBe("統計學");
  await call("update_course", { id: course.id, name: "機率" });
  expect(store.data.courses[0]!.name).toBe("機率");
  await call("delete_course", { id: course.id });
  expect(store.data.courses).toEqual([]);
  expect(await store.undo()).toBe("AI 刪除課程：機率");
});

test("add_assignment uses the disk for the folder name and returns the id", async () => {
  const courseId = await addCourse(store, { name: "統計學" });
  const text = await call("add_assignment", {
    courseId,
    title: "期中報告",
    due: "2026-11-28T23:59",
  });
  const a = store.data.assignments[0]!;
  expect(a.folder).toBe(path.join("作業", "期中報告"));
  expect(a.due).toBe("2026-11-28T23:59");
  expect(text).toContain(a.id);
  await call("update_assignment", { id: a.id, status: "已繳交", due: null });
  expect(store.data.assignments[0]).toMatchObject({
    status: "已繳交",
    due: null,
  });
  await call("delete_assignment", { id: a.id });
  expect(store.data.assignments).toEqual([]);
});

test("add_steps adds many steps as one AI undo entry", async () => {
  const courseId = await addCourse(store, { name: "統計學" });
  const a = await addAssignment(store, courseId, { title: "期中報告" });
  const text = await call("add_steps", {
    assignmentId: a,
    steps: [
      { title: "讀資料", minutes: 60 },
      { title: "寫初稿", minutes: 120 },
      { title: "修改" },
    ],
  });
  const steps = store.data.assignments[0]!.steps;
  expect(steps).toHaveLength(3);
  for (const s of steps) expect(text).toContain(s.id);
  expect(await store.undo()).toBe("AI 新增 3 個步驟：期中報告");
  expect(store.data.assignments[0]!.steps).toEqual([]);
});

test("update_step and delete_step change a 步驟", async () => {
  const courseId = await addCourse(store, { name: "統計學" });
  const a = await addAssignment(store, courseId, { title: "期中報告" });
  const [s] = await addSteps(store, a, [{ title: "讀資料" }]);
  await call("update_step", { id: s, done: true, minutes: 45 });
  expect(store.data.assignments[0]!.steps[0]).toMatchObject({
    done: true,
    minutes: 45,
  });
  await call("delete_step", { id: s });
  expect(store.data.assignments[0]!.steps).toEqual([]);
});

test("schedule_step plans a linked 行程 and returns its id", async () => {
  const courseId = await addCourse(store, { name: "統計學" });
  const a = await addAssignment(store, courseId, { title: "期中報告" });
  const [s] = await addSteps(store, a, [{ title: "讀資料", minutes: 90 }]);
  const text = await call("schedule_step", {
    id: s,
    date: "2026-11-25",
    start: "19:00",
  });
  const event = store.data.events[0]!;
  expect(event).toMatchObject({ assignmentId: a, stepId: s, end: "20:30" });
  expect(text).toContain(event.id);
  expect(text).toContain("2026-11-25（三）19:00–20:30");
  expect(await store.undo()).toBe("AI 安排步驟：讀資料");
});

test("a bad step count reaches the model as 輸入有誤", async () => {
  const courseId = await addCourse(store, { name: "統計學" });
  const a = await addAssignment(store, courseId, { title: "期中報告" });
  await expect(
    call("add_steps", { assignmentId: a, steps: [] }),
  ).rejects.toThrow("輸入有誤");
});

test("a faux run adds a 行程 and a 課程 end to end", async () => {
  const results = await runTools(tools, [
    fauxToolCall("add_event", {
      events: [
        { title: "打工", date: "2026-11-25", start: "14:00", end: "16:00" },
      ],
    }),
    fauxToolCall("add_event", {
      events: [
        { title: "壞的", date: "2026-11-25", start: "16:00", end: "14:00" },
      ],
    }),
    fauxToolCall("update_course", {
      id: "nope",
      classTimes: [{ date: "2026-11-23", start: "10:00", end: "12:00" }],
    }),
  ]);
  expect(results[0]).toMatchObject({ isError: false });
  expect(results[0]!.text).toContain("已新增行程「打工」");
  expect(results[1]).toEqual({
    isError: true,
    text: "結束時間要晚於開始時間",
  });
  expect(results[2]).toEqual({ isError: true, text: "找不到這個課程" });
  expect(store.data.events.map((e) => e.title)).toEqual(["打工"]);
});

test("two changes in one turn both land (tools run one at a time)", async () => {
  const id = await repeating();
  const results = await runTools(tools, [
    fauxToolCall("delete_event", {
      items: [{ id, occurrenceDate: "2026-11-25" }],
    }),
    fauxToolCall("delete_event", {
      items: [{ id, occurrenceDate: "2026-12-02" }],
    }),
  ]);
  expect(results.map((r) => r.isError)).toEqual([false, false]);
  expect(store.data.events[0]!.repeat!.skip.sort()).toEqual([
    "2026-11-25",
    "2026-12-02",
  ]);
});

test("update_event moving a whole series by one week moves its first date the same", async () => {
  const id = await repeating();
  await call("update_event", {
    id,
    scope: "all",
    occurrenceDate: "2026-11-25",
    date: "2026-11-26",
  });
  expect(store.data.events[0]!.date).toBe("2026-11-19");
});

test("update_event refuses a new date for a whole series without saying which week", async () => {
  const id = await repeating();
  await expect(
    call("update_event", { id, scope: "all", date: "2026-11-26" }),
  ).rejects.toThrow("occurrenceDate");
  expect(store.data.events[0]!.date).toBe("2026-11-18");
});

test("a single change on a day the 行程 does not happen is refused", async () => {
  const id = await repeating();
  for (const occurrenceDate of ["2026-11-26", "2026-11-11"])
    await expect(
      call("delete_event", { items: [{ id, occurrenceDate }] }),
    ).rejects.toThrow("這天沒有這個行程");
  await expect(
    call("update_event", {
      id,
      scope: "single",
      occurrenceDate: "2026-11-27",
      start: "15:00",
    }),
  ).rejects.toThrow("這天沒有這個行程");
  expect(store.data.events).toHaveLength(1);
  expect(store.data.events[0]!.repeat!.skip).toEqual([]);
});

test("update_event changes the 類別 (an empty one clears it) and stops a weekly repeat", async () => {
  const id = await repeating();
  const category = store.data.categories[0]!;
  await call("update_event", { id, scope: "all", categoryId: category.id });
  expect(store.data.events[0]!.categoryId).toBe(category.id);
  await call("update_event", { id, scope: "all", categoryId: "" });
  expect(store.data.events[0]!.categoryId).toBeNull();
  await call("update_event", { id, scope: "all", repeat: null });
  expect(store.data.events[0]!.repeat).toBeNull();
});

test("update_course with a name and class times is one undo entry", async () => {
  const courseId = await addCourse(store, { name: "統計學" });
  await call("update_course", {
    id: courseId,
    name: "機率",
    classTimes: [{ date: "2026-11-23", start: "10:00", end: "12:00" }],
  });
  expect(store.data.courses[0]!.name).toBe("機率");
  expect(store.data.events).toHaveLength(1);
  expect(store.data.events[0]!.title).toBe("機率");
  expect(await store.undo()).toBe("AI 修改課程：機率");
  expect(store.data.courses[0]!.name).toBe("統計學");
  expect(store.data.events).toEqual([]);
});

test("the tool texts say where 類別 ids come from and how to stop a repeat", () => {
  const text = (name: string) =>
    tools.find((t) => t.name === name)!.description;
  expect(text("add_event")).toContain("類別 line of <context>");
  expect(text("update_event")).toContain("repeat: null stops a weekly repeat");
  expect(text("update_event")).toContain('categoryId "" clears');
});

test("update_course adding several class times is one entry named 「AI 新增上課時間：<課名>」", async () => {
  const id = await addCourse(store, { name: "國文" });
  await call("update_course", {
    id,
    classTimes: [
      { date: "2026-11-23", start: "10:00", end: "12:00" },
      { date: "2026-11-25", start: "13:00", end: "15:00" },
    ],
  });
  expect(store.data.events).toHaveLength(2);
  expect(await store.undo()).toBe("AI 新增上課時間：國文");
});
