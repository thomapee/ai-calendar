import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
import { readdir } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import {
  addDays,
  dayOfWeek,
  occurrencesInWeek,
  type Occurrence,
  WEEKDAYS,
} from "../../../shared/calendar";
import { APP_TOOL_LABELS } from "../../../shared/agent";
import { dateSchema } from "../../../shared/schema";
import type { Data } from "../../../shared/types";
import { ActionError, parse } from "../../actions";
import { folderOf } from "../../courses";
import { fullId, kindOf, shortId } from "./codes";
import { appTool } from "./define";
import type { AppToolDeps } from "./index";

/** A name on one line: it goes in a list, and in the block of a message (`contextBlock`). */
const oneLine = (s: string) => s.replace(/[\r\n]+/g, " ");

/** "2026-11-25" as "2026-11-25（三）". */
function withWeekday(date: string): string {
  return `${date}（${WEEKDAYS[dayOfWeek(date)]}）`;
}

/** "2026-11-28T23:59" as "2026-11-28（六）23:59". */
function dueText(due: string): string {
  const [date = "", time = ""] = due.split("T");
  return `${withWeekday(date)}${time}`;
}

/**
 * The 行程 (repeats expanded) and 作業 due in the `days` days from `from`, one line each in date
 * order, with ids for the change tools.
 */
export function readCalendar(
  data: Readonly<Data>,
  range: { from: string; days: number },
): string {
  const last = addDays(range.from, range.days - 1);
  const rows: { date: string; time: string; line: string }[] = [];

  for (let day = 0; day < range.days; day += 7) {
    const occurrences: Occurrence[] = occurrencesInWeek(
      data.events,
      addDays(range.from, day),
    );
    for (const o of occurrences) {
      // Seven-day windows from `from` never overlap; the last may run past the range.
      if (o.occurrenceDate > last) continue;
      const extra = [
        o.repeat ? "每週重複" : "",
        o.notes ? `備註：${o.notes}` : "",
        `id: ${shortId(data, o.id)}`,
      ].filter(Boolean);
      rows.push({
        date: o.occurrenceDate,
        time: o.start,
        line: `${withWeekday(o.occurrenceDate)} ${o.start}–${o.end} ${o.title}（${extra.join("，")}）`,
      });
    }
  }

  for (const a of data.assignments) {
    if (!a.due) continue;
    const [date = "", time = ""] = a.due.split("T");
    if (date < range.from || date > last) continue;
    const course = data.courses.find((c) => c.id === a.courseId);
    const info = [
      course?.name ?? "",
      a.status === "已繳交" ? "已繳交" : "",
      `id: ${shortId(data, a.id)}`,
    ].filter(Boolean);
    rows.push({
      date,
      time,
      line: `${dueText(a.due)} 截止：${a.title}（${info.join("，")}）`,
    });
  }

  const header = `${range.from} 到 ${last}`;
  if (rows.length === 0) return `${header}：沒有行程或作業截止。`;
  rows.sort((a, b) =>
    a.date === b.date
      ? a.time.localeCompare(b.time)
      : a.date.localeCompare(b.date),
  );
  return [`${header}：`, ...rows.map((r) => r.line)].join("\n");
}

/**
 * Every 課程 (name, id) with its unfinished 作業 (title, id, due) under it, so the model finds a
 * 作業 by name in one call; folders and descriptions are `readCourse`.
 */
export function readCourses(data: Readonly<Data>): string {
  const lines: string[] = [];
  for (const c of data.courses) {
    const open = data.assignments.filter(
      (a) => a.courseId === c.id && a.status === "未完成",
    );
    lines.push(
      `${oneLine(c.name)}（id: ${shortId(data, c.id)}${open.length === 0 ? "，沒有未完成作業" : ""}）`,
    );
    for (const a of open)
      lines.push(
        `  作業：${oneLine(a.title)}（id: ${shortId(data, a.id)}，${a.due ? `截止 ${dueText(a.due)}` : "無截止日"}）`,
      );
  }
  if (lines.length === 0) lines.push("還沒有課程。");
  return lines.join("\n");
}

/** Files under a folder, as paths inside it (none when it is missing); `more` when cut short. */
export type ListFiles = (
  dir: string,
) => Promise<{ files: string[]; more: boolean }>;

/** Files Windows and Office leave in a folder: no one's work, only noise in a list. */
const NOISE = /^(?:desktop\.ini|thumbs\.db|~\$.*)$/i;
/**
 * Folders a program fills (a Python environment the AI made in 產出, a project's packages):
 * thousands of files no one wrote, listed as the folder alone and never walked.
 */
const TOOL_FOLDER =
  /^(?:node_modules|\.venv|venv|env|\.git|__pycache__|\.ipynb_checkpoints|\.pytest_cache)$/i;
/** Entries looked at under one folder: a course's files are fewer, and a list stays quick. */
const MAX_SEEN = 2000;

export const listFiles: ListFiles = async (dir) => {
  const files: string[] = [];
  const queue = [""];
  let seen = 0;
  while (queue.length > 0) {
    const rel = queue.shift()!;
    const entries = await readdir(path.join(dir, rel), {
      withFileTypes: true,
    }).catch(() => []);
    for (const e of entries) {
      if (++seen > MAX_SEEN) return { files: files.sort(), more: true };
      const name = path.join(rel, e.name);
      if (e.isDirectory())
        if (TOOL_FOLDER.test(e.name)) files.push(`${name}${path.sep}…`);
        else queue.push(name);
      else if (e.isFile() && !NOISE.test(e.name)) files.push(name);
    }
  }
  return { files: files.sort(), more: false };
};

/** Files listed in one line before the rest are only counted. */
const MAX_FILES = 30;

/** "a.pdf、b.docx", or 沒有檔案, so the model needs no command to look. */
async function filesText(dir: string | null, list: ListFiles): Promise<string> {
  const { files, more } = dir ? await list(dir) : { files: [], more: false };
  if (files.length === 0) return "沒有檔案";
  const shown = files.slice(0, MAX_FILES).join("、");
  if (more) return `${shown}…等超過 ${files.length} 個`;
  return files.length > MAX_FILES ? `${shown}…等 ${files.length} 個` : shown;
}

/**
 * One 課程: its folder, the files in its 教材, its unfinished 作業 (title, id, due) and the
 * finished ones as titles; a 作業's own details are `readAssignment`.
 */
export async function readCourse(
  data: Readonly<Data>,
  defaultRoot: string,
  id: string,
  list: ListFiles = listFiles,
): Promise<string> {
  const c = data.courses.find((x) => x.id === id);
  if (!c) throw new ActionError("找不到這個課程");
  const materials = folderOf(data, defaultRoot, "教材", c.id);
  const lines = [
    `${oneLine(c.name)}（id: ${shortId(data, c.id)}，資料夾：${folderOf(data, defaultRoot, "課程", c.id)}）`,
    `教材（${materials}）：${await filesText(materials, list)}`,
  ];
  const mine = data.assignments.filter((a) => a.courseId === c.id);
  const open = mine.filter((a) => a.status === "未完成");
  const done = mine.filter((a) => a.status !== "未完成");
  if (open.length === 0) lines.push("沒有未完成的作業。");
  for (const a of open)
    lines.push(
      `作業：${oneLine(a.title)}（id: ${shortId(data, a.id)}，${a.due ? `截止 ${dueText(a.due)}` : "無截止日"}）`,
    );
  if (done.length > 0)
    lines.push(
      `已完成：${done.map((a) => `${oneLine(a.title)}（id: ${shortId(data, a.id)}）`).join("、")}`,
    );
  return lines.join("\n");
}

/**
 * One 作業: its course, due, make-up date, TronClass link, folder and description, the files in
 * its 附件 and 產出, and the files in its course's 教材, where what it asks for is often explained.
 */
export async function readAssignment(
  data: Readonly<Data>,
  defaultRoot: string,
  id: string,
  list: ListFiles = listFiles,
): Promise<string> {
  const a = data.assignments.find((x) => x.id === id);
  const c = a && data.courses.find((x) => x.id === a.courseId);
  if (!a || !c) throw new ActionError("找不到這個作業");
  const due = a.due ? `截止 ${dueText(a.due)}` : "無截止日";
  const makeUp = a.makeUpUntil ? `，補繳到 ${dueText(a.makeUpUntil)}` : "";
  const linked = a.tronclassId !== undefined ? "，已連 TronClass" : "";
  const materials = folderOf(data, defaultRoot, "教材", c.id);
  const lines = [
    `作業：${oneLine(a.title)}（${oneLine(c.name)}，id: ${shortId(data, a.id)}，${a.status}，${due}${makeUp}${linked}，資料夾：${folderOf(data, defaultRoot, "作業", a.id)}）`,
  ];
  if (a.description) lines.push(`說明：${a.description}`);
  for (const kind of ["附件", "產出"] as const)
    lines.push(
      `${kind}：${await filesText(folderOf(data, defaultRoot, kind, a.id), list)}`,
    );
  lines.push(`課程教材（${materials}）：${await filesText(materials, list)}`);
  return lines.join("\n");
}

export function readTools(deps: AppToolDeps): ToolDefinition[] {
  const root = () => deps.disk.defaultRoot;
  return [
    appTool({
      name: "read_calendar",
      label: APP_TOOL_LABELS.read_calendar!,
      description:
        "Events and assignment due dates in a range. from YYYY-MM-DD, days 1-31 (default 7).",
      params: z.object({
        from: z.string(),
        days: z.number().int().min(1).max(31).default(7),
      }),
      run: (args) => {
        parse(dateSchema, args.from);
        return Promise.resolve(readCalendar(deps.store.data, args));
      },
    }),
    appTool({
      name: "read_courses",
      label: APP_TOOL_LABELS.read_courses!,
      description:
        "No id: every course and its unfinished assignments. id of a course: its 教材 files and assignments. Of an assignment: its due, description, files in 附件 and 產出, and its course's 教材 files.",
      params: z.object({ id: z.string().optional() }),
      run: ({ id }) => {
        const data = deps.store.data;
        if (!id) return Promise.resolve(readCourses(data));
        const found = fullId(data, id, ["course", "assignment"], true);
        return kindOf(data, found) === "assignment"
          ? readAssignment(data, root(), found)
          : readCourse(data, root(), found);
      },
    }),
  ];
}
