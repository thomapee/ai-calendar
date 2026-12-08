import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
import { readdirSync } from "node:fs";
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
import { fullId, shortId } from "./codes";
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
  defaultRoot: string,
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
    const folder = folderOf(data, defaultRoot, "作業", a.id);
    const info = [
      course?.name ?? "",
      a.status === "已繳交" ? "已繳交" : "",
      `id: ${shortId(data, a.id)}`,
      folder ? `資料夾：${folder}` : "",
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

/** Files under a folder, as paths inside it; none when it is missing. */
export type ListFiles = (dir: string) => string[];

export const listFiles: ListFiles = (dir) => {
  try {
    return readdirSync(dir, { recursive: true, withFileTypes: true })
      .filter((e) => e.isFile())
      .map((e) => path.relative(dir, path.join(e.parentPath, e.name)))
      .sort();
  } catch {
    return [];
  }
};

/** Files listed in one line before the rest are only counted. */
const MAX_FILES = 30;

/** "a.pdf、b.docx", or 沒有檔案, so the model needs no command to look. */
function filesText(dir: string | null, list: ListFiles): string {
  const files = dir ? list(dir) : [];
  if (files.length === 0) return "沒有檔案";
  const shown = files.slice(0, MAX_FILES).join("、");
  return files.length > MAX_FILES ? `${shown}…等 ${files.length} 個` : shown;
}

/**
 * One 課程: its folder and the files in its 教材 once, the unfinished 作業 with due, description,
 * folder (relative to the course) and the files in their 附件 and 產出, and the finished ones as
 * titles and ids.
 */
export function readCourse(
  data: Readonly<Data>,
  defaultRoot: string,
  id: string,
  list: ListFiles = listFiles,
): string {
  const c = data.courses.find((x) => x.id === id);
  if (!c) throw new ActionError("找不到這個課程");
  const materials = folderOf(data, defaultRoot, "教材", c.id);
  const lines = [
    `${c.name}（id: ${shortId(data, c.id)}，資料夾：${folderOf(data, defaultRoot, "課程", c.id)}）`,
    `教材（${materials}）：${filesText(materials, list)}`,
  ];
  const mine = data.assignments.filter((a) => a.courseId === c.id);
  const open = mine.filter((a) => a.status === "未完成");
  const done = mine.filter((a) => a.status !== "未完成");
  if (open.length === 0) lines.push("沒有未完成的作業。");
  for (const a of open) {
    const due = a.due ? `截止 ${dueText(a.due)}` : "無截止日";
    const makeUp = a.makeUpUntil ? `，補繳到 ${dueText(a.makeUpUntil)}` : "";
    const linked = a.tronclassId !== undefined ? "，已連 TronClass" : "";
    lines.push(
      `作業：${a.title}（id: ${shortId(data, a.id)}，${due}${makeUp}${linked}，資料夾：${a.folder}）`,
    );
    if (a.description) lines.push(`  說明：${a.description}`);
    for (const kind of ["附件", "產出"] as const)
      lines.push(
        `  ${kind}：${filesText(folderOf(data, defaultRoot, kind, a.id), list)}`,
      );
  }
  if (done.length > 0)
    lines.push(
      `已完成：${done.map((a) => `${a.title}（id: ${shortId(data, a.id)}）`).join("、")}`,
    );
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
        return Promise.resolve(readCalendar(deps.store.data, root(), args));
      },
    }),
    appTool({
      name: "read_courses",
      label: APP_TOOL_LABELS.read_courses!,
      description:
        "No id: every course and its unfinished assignments. id: that course's files in 教材, its unfinished assignments (due, description, files in 附件 and 產出) and finished ones.",
      params: z.object({ id: z.string().optional() }),
      run: ({ id }) =>
        Promise.resolve(
          id
            ? readCourse(deps.store.data, root(), fullId(deps.store.data, id))
            : readCourses(deps.store.data),
        ),
    }),
  ];
}
