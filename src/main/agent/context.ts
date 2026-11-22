import type { AiContext } from "../../shared/agent";
import { dayOfWeek } from "../../shared/calendar";
import type { Data } from "../../shared/types";
import { assignmentDir, workspaceRoot } from "../courses";

/*
 * What the student is looking at reaches the model as a block at the start of their message.
 * The chat shows only the text after it.
 */

const OPEN = "<context>\n";
const CLOSE = "\n</context>";
const GAP = "\n\n";
const WEEKDAYS = "日一二三四五六";

const pad = (n: number) => String(n).padStart(2, "0");

/** "2026-11-25（三）" */
function dayLabel(date: string): string {
  return `${date}（${WEEKDAYS[dayOfWeek(date)]}）`;
}

function nowLine(now: Date): string {
  const date = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  return `現在：${dayLabel(date)}${pad(now.getHours())}:${pad(now.getMinutes())}`;
}

/** The block for a message: always the time, then the 作業 and 時段 when given. */
export function contextBlock(
  data: Readonly<Data>,
  defaultRoot: string,
  ctx: AiContext,
  now: Date,
): string {
  const lines = [nowLine(now)];
  const a = ctx.assignmentId
    ? data.assignments.find((x) => x.id === ctx.assignmentId)
    : undefined;
  const course = a && data.courses.find((c) => c.id === a.courseId);
  if (a && course) {
    const due = a.due ? `截止 ${a.due.replace("T", " ")}` : "沒有截止";
    const dir = assignmentDir(workspaceRoot(data, defaultRoot), course, a);
    lines.push(
      `作業：${a.title}（${course.name}，${due}，id: ${a.id}，資料夾：${dir}）`,
    );
  }
  if (ctx.range) {
    const { date, start, end } = ctx.range;
    lines.push(`時段：${dayLabel(date)}${start}–${end}`);
  }
  return `${OPEN}${lines.join("\n")}${CLOSE}`;
}

export function withContext(block: string, text: string): string {
  return `${block}${GAP}${text}`;
}

/** A message's block (null when it has none) and the student's own text. */
export function splitContext(message: string): {
  block: string | null;
  text: string;
} {
  if (!message.startsWith(OPEN)) return { block: null, text: message };
  const end = message.indexOf(CLOSE + GAP);
  if (end < 0) return { block: null, text: message };
  return {
    block: message.slice(0, end + CLOSE.length),
    text: message.slice(end + CLOSE.length + GAP.length),
  };
}

/** The same block with the time line brought up to `now` (for 編輯). */
export function refreshNow(block: string, now: Date): string {
  return block.replace(/^現在：.*$/m, nowLine(now));
}
