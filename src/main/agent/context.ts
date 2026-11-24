import type { AiContext } from "../../shared/agent";
import {
  dayOfWeek,
  fromMinutes,
  localMinutes,
  localToday,
  WEEKDAYS,
} from "../../shared/calendar";
import type { Data } from "../../shared/types";
import { assignmentDir, workspaceRoot } from "../courses";

/*
 * What the student is looking at reaches the model as a block at the start of their message.
 * The chat shows only the text after it.
 */

const OPEN = "<context>\n";
const CLOSE = "\n</context>";
const GAP = "\n\n";

/** "2026-11-25（三）" */
function dayLabel(date: string): string {
  return `${date}（${WEEKDAYS[dayOfWeek(date)]}）`;
}

function nowLine(now: Date): string {
  return `現在：${dayLabel(localToday(now))}${fromMinutes(localMinutes(now))}`;
}

const ATTACHMENT = "附件：";

/** A name the student typed, on one line: a newline in it must not make a line of its own. */
const oneLine = (s: string) => s.replace(/[\r\n]+/g, " ");

/**
 * The block for a message: always the time, then one line of course names and ids, then the 作業
 * and 時段 when given, then one line per attached file (its absolute path).
 */
export function contextBlock(
  data: Readonly<Data>,
  defaultRoot: string,
  ctx: AiContext,
  now: Date,
  attachments: readonly string[] = [],
): string {
  const lines = [nowLine(now)];
  if (data.courses.length > 0)
    lines.push(
      `課程：${data.courses.map((c) => `${oneLine(c.name)}（id: ${c.id}）`).join("、")}`,
    );
  const a = ctx.assignmentId
    ? data.assignments.find((x) => x.id === ctx.assignmentId)
    : undefined;
  const course = a && data.courses.find((c) => c.id === a.courseId);
  if (a && course) {
    const due = a.due ? `截止 ${a.due.replace("T", " ")}` : "沒有截止";
    const dir = assignmentDir(workspaceRoot(data, defaultRoot), course, a);
    lines.push(
      `作業：${oneLine(a.title)}（${oneLine(course.name)}，${due}，id: ${a.id}，資料夾：${dir}）`,
    );
  }
  if (ctx.range) {
    const { date, start, end } = ctx.range;
    lines.push(`時段：${dayLabel(date)}${start}–${end}`);
  }
  for (const file of attachments) lines.push(`${ATTACHMENT}${file}`);
  return `${OPEN}${lines.join("\n")}${CLOSE}`;
}

export function withContext(block: string, text: string): string {
  return `${block}${GAP}${text}`;
}

/** A message's block (null when it has none), the student's own text and the files attached. */
export function splitContext(message: string): {
  block: string | null;
  text: string;
  attachments: string[];
} {
  if (!message.startsWith(OPEN))
    return { block: null, text: message, attachments: [] };
  const end = message.indexOf(CLOSE + GAP);
  if (end < 0) return { block: null, text: message, attachments: [] };
  const block = message.slice(0, end + CLOSE.length);
  return {
    block,
    text: message.slice(end + CLOSE.length + GAP.length),
    attachments: block
      .split("\n")
      .filter((line) => line.startsWith(ATTACHMENT))
      .map((line) => line.slice(ATTACHMENT.length)),
  };
}

/** The same block with the time line brought up to `now` (for 編輯). */
export function refreshNow(block: string, now: Date): string {
  return block.replace(/^現在：.*$/m, nowLine(now));
}
