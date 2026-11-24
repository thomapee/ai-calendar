import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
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
import { appTool } from "./define";
import type { AppToolDeps } from "./index";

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

  const seen = new Set<string>();
  for (let day = 0; day < range.days; day += 7) {
    const occurrences: Occurrence[] = occurrencesInWeek(
      data.events,
      addDays(range.from, day),
    );
    for (const o of occurrences) {
      if (o.occurrenceDate < range.from || o.occurrenceDate > last) continue;
      const key = `${o.id}/${o.occurrenceDate}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const extra = [
        o.repeat ? "每週重複" : "",
        o.notes ? `備註：${o.notes}` : "",
        `id: ${o.id}`,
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
      `id: ${a.id}`,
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

/** One line per 課程 (name, id, unfinished 作業), then the 類別; the details are `readCourse`. */
export function readCourses(data: Readonly<Data>): string {
  const lines = data.courses.map((c) => {
    const open = data.assignments.filter(
      (a) => a.courseId === c.id && a.status === "未完成",
    ).length;
    return `${c.name}（id: ${c.id}，未完成作業 ${open}）`;
  });
  if (lines.length === 0) lines.push("還沒有課程。");
  lines.push(
    data.categories.length === 0
      ? "沒有類別。"
      : `類別：${data.categories.map((k) => `${k.name}（id: ${k.id}）`).join("、")}`,
  );
  return lines.join("\n");
}

/**
 * One 課程: its folder and 教材 folder once, the unfinished 作業 with due, description, 步驟 and
 * their folder (relative to the course), and the finished ones as titles and ids.
 */
export function readCourse(
  data: Readonly<Data>,
  defaultRoot: string,
  id: string,
): string {
  const c = data.courses.find((x) => x.id === id);
  if (!c) throw new ActionError("找不到這個課程");
  const lines = [
    `${c.name}（id: ${c.id}，資料夾：${folderOf(data, defaultRoot, "課程", c.id)}，教材：${folderOf(data, defaultRoot, "教材", c.id)}）`,
  ];
  const mine = data.assignments.filter((a) => a.courseId === c.id);
  const open = mine.filter((a) => a.status === "未完成");
  const done = mine.filter((a) => a.status !== "未完成");
  if (open.length === 0) lines.push("沒有未完成的作業。");
  for (const a of open) {
    const due = a.due ? `截止 ${dueText(a.due)}` : "無截止日";
    lines.push(`作業：${a.title}（id: ${a.id}，${due}，資料夾：${a.folder}）`);
    if (a.description) lines.push(`  說明：${a.description}`);
    for (const st of a.steps) {
      const minutes = st.minutes === null ? "" : `${st.minutes} 分鐘，`;
      lines.push(
        `  ${st.done ? "✓" : "○"} ${st.title}（${minutes}id: ${st.id}）`,
      );
    }
  }
  if (done.length > 0)
    lines.push(
      `已完成：${done.map((a) => `${a.title}（id: ${a.id}）`).join("、")}`,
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
        "Events and assignment due dates in a range, with ids. from YYYY-MM-DD, days 1-31 (default 7).",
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
        "All courses, one line each: name, id, count of unfinished assignments; then the categories.",
      params: z.object({}),
      run: () => Promise.resolve(readCourses(deps.store.data)),
    }),
    appTool({
      name: "read_course",
      label: APP_TOOL_LABELS.read_course!,
      description:
        "One course: folders, unfinished assignments (due, steps, folder), finished ones as titles.",
      params: z.object({ id: z.string() }),
      run: ({ id }) => Promise.resolve(readCourse(deps.store.data, root(), id)),
    }),
  ];
}
