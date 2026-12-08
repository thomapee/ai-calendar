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
import { shortId } from "./tools/codes";

/*
 * What the student is looking at reaches the model as a block at the start of their message.
 * The chat shows only the text after it.
 */

const OPEN = "<context>\n";
const CLOSE = "\n</context>";
const GAP = "\n\n";
const NL = "\n";

/** "2026-11-25（三）" */
function dayLabel(date: string): string {
  return `${date}（${WEEKDAYS[dayOfWeek(date)]}）`;
}

function nowLine(now: Date): string {
  return `現在：${dayLabel(localToday(now))}${fromMinutes(localMinutes(now))}`;
}

const ATTACHMENT = "附件：";
/** Heads the list of 課程 and their unfinished 作業 (`readCourses`), last in the block. */
const INDEX = "課程和未完成作業：";

/** A name the student typed, on one line: a newline in it must not make a line of its own. */
const oneLine = (s: string) => s.replace(/[\r\n]+/g, " ");

/**
 * The block for a message: always the time, then the 作業 when given, then one line per attached
 * file (its absolute path), then `index` when given: the 課程 and 作業 almost every request starts
 * from, so the model needs no call to look them up.
 */
export function contextBlock(
  data: Readonly<Data>,
  defaultRoot: string,
  ctx: AiContext,
  now: Date,
  attachments: readonly string[] = [],
  index?: string,
): string {
  const lines = [nowLine(now)];
  const a = ctx.assignmentId
    ? data.assignments.find((x) => x.id === ctx.assignmentId)
    : undefined;
  const course = a && data.courses.find((c) => c.id === a.courseId);
  if (a && course) {
    const due = a.due ? `截止 ${a.due.replace("T", " ")}` : "沒有截止";
    const dir = assignmentDir(workspaceRoot(data, defaultRoot), course, a);
    // Whether it can be handed in with tronclass_submit.
    const linked = a.tronclassId !== undefined ? "，已連 TronClass" : "";
    lines.push(
      `作業：${oneLine(a.title)}（${oneLine(course.name)}，${due}，id: ${shortId(data, a.id)}${linked}，資料夾：${dir}）`,
    );
  }
  for (const file of attachments) lines.push(`${ATTACHMENT}${file}`);
  if (index !== undefined) lines.push(INDEX, index);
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
    // Not from the list of 課程 and 作業, whose names the student chose.
    attachments: beforeIndex(block)
      .filter((line) => line.startsWith(ATTACHMENT))
      .map((line) => line.slice(ATTACHMENT.length)),
  };
}

/** The same block with the time brought up to date (for 編輯); the 作業 and 附件 lines stay. */
export function refreshBlock(block: string, now: Date): string {
  const rest = block
    .split(NL)
    .slice(1, -1)
    .filter((line) => !line.startsWith("現在："));
  return `${OPEN}${[nowLine(now), ...rest].join(NL)}${CLOSE}`;
}

/** A block's lines up to its list of 課程 and 作業. */
function beforeIndex(block: string): string[] {
  const lines = block.split(NL);
  const at = lines.indexOf(INDEX);
  return at < 0 ? lines : lines.slice(0, at);
}

/** The list of 課程 and 作業 a block carries, or null. */
export function indexIn(block: string | null): string | null {
  if (!block) return null;
  const lines = block.slice(OPEN.length, -CLOSE.length).split(NL);
  const at = lines.indexOf(INDEX);
  return at < 0 ? null : lines.slice(at + 1).join(NL);
}
