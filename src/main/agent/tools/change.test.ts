import { mkdtemp } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fauxToolCall } from "@earendil-works/pi-ai/providers/faux";
import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
import { addAssignment, addCourse } from "../../actions";
import { addEvent, input, openTempStore } from "../../actions/test-helpers";
import { realDisk } from "../../courses";
import type { Store } from "../../store";
import { addDays } from "../../../shared/calendar";
import { appTools } from ".";
import { runTools, runTurn } from "./test-run";
import { shortId } from "./codes";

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
      "add_event",
      "update_event",
      "save_course",
      "save_assignment",
      "delete",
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
    `已新增行程「打工」2026-11-25（三）14:00–16:00（id: ${shortId(store.data, event.id)}）`,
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
  for (const e of store.data.events)
    expect(text).toContain(`id: ${shortId(store.data, e.id)}`);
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
  expect(text).toContain(`id: ${shortId(store.data, copy.id)}`);
  expect(await store.undo()).toBe("AI 修改行程：社團");
});

test("update_event all changes the whole series", async () => {
  const id = await repeating();
  await call("update_event", { id, scope: "all", title: "讀書會" });
  expect(store.data.events).toHaveLength(1);
  expect(store.data.events[0]!.title).toBe("讀書會");
});

test("delete with a date skips it; without one it removes the 行程", async () => {
  const id = await repeating();
  await call("delete", {
    kind: "event",
    items: [{ id, occurrenceDate: "2026-11-25" }],
  });
  expect(store.data.events[0]!.repeat?.skip).toEqual(["2026-11-25"]);
  const text = await call("delete", { kind: "event", items: [{ id }] });
  expect(text).toContain("「社團」");
  expect(store.data.events).toEqual([]);
  expect(await store.undo()).toBe("AI 刪除行程：社團");
});

test("delete removes several 行程 as one AI undo entry", async () => {
  const a = await repeating();
  const b = await addEvent(store, { ...input, title: "讀書" });
  await call("delete", {
    kind: "event",
    items: [{ id: a, occurrenceDate: "2026-11-25" }, { id: b }],
  });
  expect(store.data.events).toHaveLength(1);
  expect(await store.undo()).toBe("AI 刪除 2 個行程");
  expect(store.data.events).toHaveLength(2);
});

test("add_course takes its class times, and update_course adds more", async () => {
  const text = await call("save_course", {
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
  await call("save_course", {
    id: course.id,
    classTimes: [{ date: "2026-11-27", start: "08:00", end: "10:00" }],
  });
  expect(store.data.events).toHaveLength(3);
  expect(await store.undo()).toBe("AI 新增上課時間：國文(一)");
  await expect(call("save_course", { id: course.id })).rejects.toThrow(
    "輸入有誤",
  );
});

test("course tools add, change and delete a 課程", async () => {
  const text = await call("save_course", { name: "統計學" });
  const course = store.data.courses[0]!;
  expect(text).toContain(`id: ${shortId(store.data, course.id)}`);
  expect(course.folder).toBe("統計學");
  await call("save_course", { id: course.id, name: "機率" });
  expect(store.data.courses[0]!.name).toBe("機率");
  await call("delete", { kind: "course", items: [{ id: course.id }] });
  expect(store.data.courses).toEqual([]);
  expect(await store.undo()).toBe("AI 刪除課程：機率");
});

test("add_assignment uses the disk for the folder name and returns the id", async () => {
  const courseId = await addCourse(store, { name: "統計學" });
  const text = await call("save_assignment", {
    courseId,
    title: "期中報告",
    due: "2026-11-28T23:59",
  });
  const a = store.data.assignments[0]!;
  expect(a.folder).toBe(path.join("作業", "期中報告"));
  expect(a.due).toBe("2026-11-28T23:59");
  expect(text).toContain(`id: ${shortId(store.data, a.id)}`);
  await call("save_assignment", { id: a.id, status: "已繳交", due: null });
  expect(store.data.assignments[0]).toMatchObject({
    status: "已繳交",
    due: null,
  });
  await call("delete", { kind: "assignment", items: [{ id: a.id }] });
  expect(store.data.assignments).toEqual([]);
});

test("add_event with an assignmentId plans a 讀書時段 linked to the 作業 and returns its id", async () => {
  const courseId = await addCourse(store, { name: "統計學" });
  const a = await addAssignment(store, courseId, { title: "期中報告" });
  const text = await call("add_event", {
    events: [
      { assignmentId: a, date: "2026-11-25", start: "19:00", end: "20:30" },
    ],
  });
  const event = store.data.events[0]!;
  expect(event).toMatchObject({
    title: "期中報告",
    assignmentId: a,
    courseId,
    end: "20:30",
  });
  expect(text).toContain(`id: ${shortId(store.data, event.id)}`);
  expect(text).toContain("2026-11-25（三）19:00–20:30");
  expect(await store.undo()).toBe("AI 安排讀書時段：期中報告");
});

test("讀書時段 are added together, an hour long without an end, and never beside an ordinary 行程", async () => {
  const courseId = await addCourse(store, { name: "統計學" });
  const a = await addAssignment(store, courseId, { title: "期中報告" });
  await expect(
    call("add_event", {
      events: [
        { title: "社團", date: "2026-11-25", start: "18:00", end: "19:00" },
        { assignmentId: a, date: "2026-11-25", start: "19:00" },
      ],
    }),
  ).rejects.toThrow("分兩次");
  expect(store.data.events).toEqual([]);
  await call("add_event", {
    events: [
      { assignmentId: a, date: "2026-11-25", start: "19:00" },
      { assignmentId: a, date: "2026-11-26", start: "19:00", end: "19:30" },
    ],
  });
  expect(store.data.events.map((e) => [e.title, e.end])).toEqual([
    ["期中報告", "20:00"],
    ["期中報告", "19:30"],
  ]);
  expect(await store.undo()).toBe("AI 安排 2 個讀書時段");
  expect(store.data.events).toEqual([]);
});

test("delete of several 作業 is all or none", async () => {
  const courseId = await addCourse(store, { name: "統計學" });
  const a = await addAssignment(store, courseId, { title: "期中報告" });
  await expect(
    call("delete", { kind: "assignment", items: [{ id: a }, { id: "nope" }] }),
  ).rejects.toThrow("找不到這個作業");
  expect(store.data.assignments).toHaveLength(1);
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
    fauxToolCall("save_course", {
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
    fauxToolCall("delete", {
      kind: "event",
      items: [{ id, occurrenceDate: "2026-11-25" }],
    }),
    fauxToolCall("delete", {
      kind: "event",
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
      call("delete", { kind: "event", items: [{ id, occurrenceDate }] }),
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

test("update_event with repeat: null stops a weekly repeat on the week given", async () => {
  const id = await repeating();
  const week = addDays(input.date, 14);
  await call("update_event", {
    id,
    scope: "all",
    occurrenceDate: week,
    repeat: null,
  });
  expect(store.data.events[0]!.repeat).toBeNull();
  expect(store.data.events[0]!.date).toBe(week);
});

test("update_course with a name and class times is one undo entry", async () => {
  const courseId = await addCourse(store, { name: "統計學" });
  await call("save_course", {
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

test("update_course adding several class times is one entry named 「AI 新增上課時間：<課名>」", async () => {
  const id = await addCourse(store, { name: "國文" });
  await call("save_course", {
    id,
    classTimes: [
      { date: "2026-11-23", start: "10:00", end: "12:00" },
      { date: "2026-11-25", start: "13:00", end: "15:00" },
    ],
  });
  expect(store.data.events).toHaveLength(2);
  expect(await store.undo()).toBe("AI 新增上課時間：國文");
});

test("the merged tools refuse what they cannot mean", async () => {
  await expect(
    call("add_event", {
      events: [{ date: "2026-11-25", start: "18:00", end: "19:00" }],
    }),
  ).rejects.toThrow("行程要有標題和結束時間");
  await expect(call("save_course", {})).rejects.toThrow("輸入有誤");
  await expect(call("save_assignment", { title: "報告" })).rejects.toThrow(
    "輸入有誤",
  );
  expect(store.data.events).toEqual([]);
});

test("a change with final ends the turn without a reply; without it the model answers", async () => {
  const add = (final?: boolean) =>
    fauxToolCall("add_event", {
      events: [
        { title: "打工", date: "2026-11-25", start: "14:00", end: "16:00" },
      ],
      ...(final !== undefined && { final }),
    });
  const ended = await runTurn(tools, [add(true)]);
  expect(ended.results[0]).toMatchObject({ isError: false });
  expect(ended.replied).toBe(false);
  expect((await runTurn(tools, [add()])).replied).toBe(true);
  // Only when every call of the step says so.
  expect((await runTurn(tools, [add(true), add(false)])).replied).toBe(true);
});
