import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
import { z } from "zod";
import {
  addDays,
  dayOfWeek,
  occurrencesInWeek,
  type Occurrence,
} from "../../../shared/calendar";
import { dateSchema } from "../../../shared/schema";
import type { Data } from "../../../shared/types";
import { folderOf } from "../../courses";
import { appTool } from "./define";
import type { AppToolDeps } from "./index";

const WEEKDAYS = "日一二三四五六";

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

/** Every 課程 with its 作業 and 步驟, and the 類別, with ids and absolute folder paths. */
export function readCourses(data: Readonly<Data>, defaultRoot: string): string {
  const lines: string[] = [];
  if (data.courses.length === 0) lines.push("還沒有課程。");
  for (const c of data.courses) {
    lines.push(
      `課程：${c.name}（id: ${c.id}，資料夾：${folderOf(data, defaultRoot, "課程", c.id)}，教材：${folderOf(data, defaultRoot, "教材", c.id)}）`,
    );
    const mine = data.assignments.filter((a) => a.courseId === c.id);
    if (mine.length === 0) lines.push("  （沒有作業）");
    for (const a of mine) {
      const parts = [
        `id: ${a.id}`,
        a.status,
        a.due ? `截止 ${dueText(a.due)}` : "無截止日",
        `資料夾：${folderOf(data, defaultRoot, "作業", a.id)}`,
        `附件：${folderOf(data, defaultRoot, "附件", a.id)}`,
        `產出：${folderOf(data, defaultRoot, "產出", a.id)}`,
      ];
      lines.push(`  作業：${a.title}（${parts.join("，")}）`);
      if (a.description) lines.push(`    說明：${a.description}`);
      for (const s of a.steps) {
        const minutes = s.minutes === null ? "" : `${s.minutes} 分鐘，`;
        lines.push(
          `    - ${s.done ? "✓" : "○"} ${s.title}（${minutes}id: ${s.id}）`,
        );
      }
    }
  }
  lines.push(
    data.categories.length === 0
      ? "沒有類別。"
      : `類別：${data.categories.map((k) => `${k.name}（id: ${k.id}）`).join("、")}`,
  );
  return lines.join("\n");
}

export function readTools(deps: AppToolDeps): ToolDefinition[] {
  const root = () => deps.disk.defaultRoot;
  return [
    appTool({
      name: "read_calendar",
      label: "查看行程",
      description:
        "Read the student's calendar: every event occurrence (repeating events expanded) and every assignment due, in the range, one line each with ids. Call this before changing an event. `from` is YYYY-MM-DD, `days` is 1-31 (default 7).",
      params: z.object({
        from: dateSchema,
        days: z.number().int().min(1).max(31).default(7),
      }),
      run: (args) =>
        Promise.resolve(readCalendar(deps.store.data, root(), args)),
    }),
    appTool({
      name: "read_courses",
      label: "查看課程",
      description:
        "Read all courses, their assignments (status, due, folder paths) and steps, and the categories, with ids. Call this before changing a course, assignment or step.",
      params: z.object({}),
      run: () => Promise.resolve(readCourses(deps.store.data, root())),
    }),
  ];
}
