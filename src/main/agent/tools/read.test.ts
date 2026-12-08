import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fauxToolCall } from "@earendil-works/pi-ai/providers/faux";
import {
  addAssignment,
  addClassTimes,
  addCourse,
  updateAssignment,
} from "../../actions";
import { openTempStore } from "../../actions/test-helpers";
import { NO_DISK } from "../../courses";
import type { Data } from "../../../shared/types";
import { shortId } from "./codes";
import {
  readAssignment,
  readCalendar,
  readCourse,
  readCourses,
  readTools,
  listFiles,
} from "./read";
import { runTools } from "./test-run";

const ROOT = path.resolve("/work");

async function sample() {
  const store = await openTempStore();
  const courseId = await addCourse(store, { name: "統計學" });
  const [eventId] = await addClassTimes(store, courseId, [
    {
      date: "2026-11-16",
      start: "10:00",
      end: "12:00",
    },
  ]);
  return { store, courseId, eventId: eventId! };
}

describe("readCalendar", () => {
  it("lists a weekly class on both Mondays with the same id", async () => {
    const { store, eventId } = await sample();
    const text = readCalendar(store.data, {
      from: "2026-11-16",
      days: 14,
    });
    const lines = text
      .split("\n")
      .filter((l) => l.includes(`id: ${shortId(store.data, eventId)}`));
    expect(lines).toHaveLength(2);
    expect(lines[0]).toContain("2026-11-16（一）");
    expect(lines[0]).toContain("10:00–12:00");
    expect(lines[1]).toContain("2026-11-23（一）");
  });

  it("leaves out a skipped date", async () => {
    const { store, eventId } = await sample();
    const data: Data = structuredClone(store.data);
    data.events.find((e) => e.id === eventId)!.repeat!.skip = ["2026-11-23"];
    const text = readCalendar(data, { from: "2026-11-16", days: 14 });
    expect(text).toContain("2026-11-16");
    expect(text).not.toContain("2026-11-23");
  });

  it("starts mid-week and stops after the days asked for", async () => {
    const { store } = await sample();
    const text = readCalendar(store.data, {
      from: "2026-11-17",
      days: 7,
    });
    expect(text).toContain("2026-11-23（一）");
    expect(text).not.toContain("2026-11-16");
  });

  it("lists a 作業 due in range with 截止", async () => {
    const { store, courseId } = await sample();
    const id = await addAssignment(store, courseId, {
      title: "期中報告",
      due: "2026-11-20T23:59",
    });
    const text = readCalendar(store.data, {
      from: "2026-11-16",
      days: 7,
    });
    expect(text).toContain("截止");
    expect(text).toContain("2026-11-20（五）23:59");
    expect(text).toContain("期中報告");
    expect(text).toContain(`id: ${shortId(store.data, id)}`);
    expect(
      readCalendar(store.data, { from: "2026-12-01", days: 7 }),
    ).not.toContain("期中報告");
  });

  it("says so when nothing is in range", async () => {
    const store = await openTempStore();
    expect(readCalendar(store.data, { from: "2026-11-16", days: 7 })).toContain(
      "沒有",
    );
  });
});

describe("readCourses", () => {
  it("lists each course with its unfinished 作業 by title, id and due", async () => {
    const { store, courseId } = await sample();
    const open = await addAssignment(store, courseId, {
      title: "期中報告",
      due: "2026-11-28T23:59",
      description: "寫三頁",
    });
    const done = await addAssignment(store, courseId, { title: "小考" });
    await updateAssignment(store, done, { status: "已繳交" });
    const other = await addCourse(store, { name: "國文" });
    const text = readCourses(store.data);
    expect(text.split("\n")).toEqual([
      `統計學（id: ${shortId(store.data, courseId)}）`,
      `  作業：期中報告（id: ${shortId(store.data, open)}，截止 2026-11-28（六）23:59）`,
      `國文（id: ${shortId(store.data, other)}，沒有未完成作業）`,
    ]);
    expect(text).not.toContain("寫三頁");
    expect(text).not.toContain(ROOT);
  });

  it("says so when there are no courses", async () => {
    const store = await openTempStore();
    expect(readCourses(store.data)).toContain("還沒有課程");
  });
});

describe("readCourse", () => {
  const files = (dir: string) =>
    Promise.resolve({
      files: dir.endsWith("教材")
        ? ["講義.pdf", path.join("第一週", "例題.docx")]
        : dir.endsWith("附件")
          ? ["說明.docx"]
          : [],
      more: false,
    });

  it("gives the course's folder and 教材 files, its unfinished 作業 in a line each, finished ones by title", async () => {
    const { store, courseId } = await sample();
    const aId = await addAssignment(store, courseId, {
      title: "期中報告",
      due: "2026-11-28T23:59",
      description: "寫三頁",
    });
    const doneId = await addAssignment(store, courseId, { title: "小考" });
    await updateAssignment(store, doneId, { status: "已繳交" });
    const data: Data = structuredClone(store.data);
    const short = (id: string) => `id: ${shortId(data, id)}`;
    expect((await readCourse(data, ROOT, courseId, files)).split("\n")).toEqual(
      [
        `統計學（${short(courseId)}，資料夾：${path.join(ROOT, "統計學")}）`,
        `教材（${path.join(ROOT, "統計學", "教材")}）：講義.pdf、${path.join("第一週", "例題.docx")}`,
        `作業：期中報告（${short(aId)}，截止 2026-11-28（六）23:59）`,
        `已完成：小考（${short(doneId)}）`,
      ],
    );
  });

  it("gives one 作業 in full, with its files and its course's 教材", async () => {
    const { store, courseId } = await sample();
    const aId = await addAssignment(store, courseId, {
      title: "期中報告",
      due: "2026-11-28T23:59",
      description: "寫三頁",
    });
    const data: Data = structuredClone(store.data);
    expect((await readAssignment(data, ROOT, aId, files)).split("\n")).toEqual([
      `作業：期中報告（統計學，id: ${shortId(data, aId)}，未完成，截止 2026-11-28（六）23:59，資料夾：${path.join(ROOT, "統計學", "作業", "期中報告")}）`,
      "說明：寫三頁",
      "附件：說明.docx",
      "產出：沒有檔案",
      `課程教材（${path.join(ROOT, "統計學", "教材")}）：講義.pdf、${path.join("第一週", "例題.docx")}`,
    ]);
  });

  it("refuses an unknown id", async () => {
    const { store } = await sample();
    await expect(readCourse(store.data, ROOT, "nope")).rejects.toThrow(
      "找不到這個課程",
    );
  });
});

describe("read tools", () => {
  it("read_courses takes a name: a course, or an assignment in full", async () => {
    const { store, courseId } = await sample();
    await addAssignment(store, courseId, {
      title: "期中報告",
      description: "寫三頁",
    });
    await addAssignment(store, courseId, { title: "期末報告" });
    const [, courses] = readTools({
      store,
      disk: { ...NO_DISK, defaultRoot: ROOT },
    });
    const [course, one, several] = await runTools(
      [courses!],
      [
        fauxToolCall("read_courses", { id: "統計學" }),
        fauxToolCall("read_courses", { id: "期中" }),
        fauxToolCall("read_courses", { id: "報告" }),
      ],
    );
    expect(course!.text).toMatch(/^統計學（id: /);
    expect(one!.text).toContain("說明：寫三頁");
    expect(several!.isError).toBe(true);
    expect(several!.text).toMatch(
      /「報告」對到不只一個：作業「期中報告」（id: \w+）、作業「期末報告」（id: \w+）/,
    );
  });

  it("rejects days above 31 and returns the week otherwise", async () => {
    const { store } = await sample();
    const [calendar] = readTools({
      store,
      disk: { ...NO_DISK, defaultRoot: ROOT },
    });
    const results = await runTools(
      [calendar!],
      [
        fauxToolCall("read_calendar", { from: "2026-11-16", days: 40 }),
        fauxToolCall("read_calendar", { from: "2026-11-16" }),
      ],
    );
    expect(results[0]!.isError).toBe(true);
    expect(results[1]!.isError).toBe(false);
    expect(results[1]!.text).toContain("2026-11-16（一）");
  });
});

test("listFiles gives the files under a folder, not those Windows and Office leave, and none for a missing one", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "files-"));
  await mkdir(path.join(dir, "第一週"));
  await mkdir(path.join(dir, ".venv", "Lib"), { recursive: true });
  for (const name of [
    "講義.pdf",
    path.join("第一週", "例題.docx"),
    path.join(".venv", "Lib", "site.py"),
    "desktop.ini",
    "Thumbs.db",
    "~$例題.docx",
  ])
    await writeFile(path.join(dir, name), "");
  expect(await listFiles(dir)).toEqual({
    files: [`.venv${path.sep}…`, path.join("第一週", "例題.docx"), "講義.pdf"],
    more: false,
  });
  expect(await listFiles(path.join(dir, "沒有"))).toEqual({
    files: [],
    more: false,
  });
});

test("listFiles stops after 2000 entries and says there are more", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "files-"));
  await Promise.all(
    Array.from({ length: 2001 }, (_, i) =>
      writeFile(path.join(dir, `${i}.txt`), ""),
    ),
  );
  const { files, more } = await listFiles(dir);
  expect(files).toHaveLength(2000);
  expect(more).toBe(true);
});
