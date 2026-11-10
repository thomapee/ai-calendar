import { z } from "zod";
import {
  classStartOn,
  resolveDue,
  type DateContext,
  type DuePhrase,
} from "@/lib/capture-dates";
import { utcMsToLocal, weekdayOf, WEEKDAY_CHARS } from "@/lib/time";
import { HHMM } from "../planner/validation";
import type { AiFailure, ChatContent } from "./deepseek";
import { normalizeName } from "./zh";

export type CaptureContext = DateContext & {
  courses: Array<{
    id: string | null;
    name: string;
    sessions: Array<{ id?: string; weekday: number; startTime: string }>;
  }>;
};

export type CaptureInput =
  | { text: string }
  | {
      image: {
        mediaType: "image/png" | "image/jpeg" | "image/webp";
        base64: string;
      };
    };

export type ItemCard = {
  kind: "assignment" | "exam" | "other";
  title: string;
  courseId: string | null;
  courseName: string | null;
  due: string | null;
  needsConfirm: boolean;
  notes: string | null;
  cancelsClass: boolean;
  skipSessionId: string | null;
};

export type SessionCard = {
  weekday: number;
  start: string;
  end: string;
  courseName: string | null;
  location: string | null;
};

export type CaptureResult =
  | { kind: "item"; items: ItemCard[] }
  | { kind: "timetable"; sessions: SessionCard[] }
  | { kind: "empty" };

/** `callJson` with db, kind, env and fetchImpl already bound. */
export type CaptureCall = <T>(o: {
  system: string;
  user: ChatContent;
  schema: z.ZodType<T>;
}) => Promise<{ ok: true; data: T } | AiFailure>;

const TITLE_MAX = 120;
const NOTES_MAX = 2000;

export function captureSystemPrompt(ctx: CaptureContext): string {
  const weekdayChar = WEEKDAY_CHARS[weekdayOf(ctx.today) - 1];
  const semester = ctx.semesterStart
    ? `學期第 1 週的星期一是 ${ctx.semesterStart}。`
    : "學期開始日未設定。";
  const courses =
    ctx.courses.length === 0
      ? "使用者的課程清單：[]（尚未建立）。"
      : `使用者的課程清單：${JSON.stringify(ctx.courses.map((c) => c.name))}。`;
  return `你是台灣大學生的學習排程助理。使用者貼上一則訊息（LINE 群組、老師信件、課程公告、學校通知）或一張截圖，請擷取其中「需要行動的事項」。
今天是 ${ctx.today}（星期${weekdayChar}，台北時間 UTC+8）。${semester}${courses}
只輸出一個 JSON 物件，不要其他文字。所有文字欄位一律使用繁體中文（台灣用語）；課程名稱、專有名詞、英文原文可保留原樣。
一般事項輸出：{"items":[{"kind":"assignment|exam|other","title":"簡短標題","course":"課程清單中的完全相同字串，不屬於任何課程則為 null","due":{...} 或 null,"notes":"標題與期限以外的有用細節（字數、範圍、地點、繳交方式、扣分規則），沒有則為 null"}]}
- kind：作業/報告/心得=assignment；考試與小考=exam；停課、社團、打工、宿舍、學校行政事項=other。
- 一則訊息可含多件事項；若沒有任何需要行動的事項（例如閒聊、訂便當），輸出 {"items":[]}。
- 訊息若更正了先前的日期，只採用新的日期。停課的 due 是被取消那堂課的開始時間；活動的 due 是活動開始時間；考試的 due 是考試開始時間。
- due 不要自己換算相對日期，照原文填其中一種寫法（weekday 用 1=星期一…7=星期日）：
  {"date":"YYYY-MM-DD"}（月/日未寫年份時取今天起最近的那一天；民國年加 1911）
  {"weekOffset":0,"weekday":5}（「這週五」weekOffset=0，「下週五」weekOffset=1）
  {"week":9,"weekday":5}（「第 9 週星期五」；只寫「第 N 週」或「第 N 週前」則 weekday 填 7）
  {"dayOffset":1}（今天=0、明天=1、後天=2）
  以上任一種都可加 "time":"HH:mm"（24 小時制，只在原文明講時間時才填；「before class」「週末前」等沒有明確時刻就不要填 time）。
- 不要編造原文沒有的資訊。
- 截圖中若有日期分隔列（例如 10/19（週一）），訊息裡的相對日期（明天、下週）以該訊息所在日期為準，不是今天。
- 若事項是某堂課停課、補假或不上課，加上 "cancelsClass":true，due 只填日期（例如 {"date":"2026-10-26"}），不要填 time。
- 若訊息裡的相對日期（明天、後天、下週…）所在的訊息，其上方的日期分隔列在截圖中看不到，加上 "dateUncertain":true，仍然給出你最佳推測的 due。日期分隔列看得到時不要加。
- 老師的提醒、示範、舉例、說明不是事項，除非它明確要求在某個時間前做某件事。
- 訊息沒有寫出課程名稱，而且課程清單中不只一門課可能符合時，course 填 null。
若圖片是週課表，改輸出 {"sessions":[{"weekday":1,"start":"HH:mm","end":"HH:mm","course":"課程清單中的名稱","room":"教室，照圖上寫法"}]}；連續的節次合併成一堂課。`;
}

// Lenient on purpose: the model's slips should degrade a field, not fail the call.
const duePhrase = z
  .object({
    date: z.string().nullish(),
    weekOffset: z.number().nullish(),
    week: z.number().nullish(),
    weekday: z.number().nullish(),
    dayOffset: z.number().nullish(),
    time: z.string().nullish(),
  })
  .nullish()
  .catch(null);

const modelItem = z.object({
  kind: z.string().nullish(),
  title: z.string().nullish(),
  course: z.string().nullish(),
  due: duePhrase,
  notes: z.string().nullish(),
  cancelsClass: z.boolean().nullish(),
  dateUncertain: z.boolean().nullish(),
});

const modelSession = z.object({
  weekday: z.number().nullish(),
  start: z.string().nullish(),
  end: z.string().nullish(),
  course: z.string().nullish(),
  room: z.string().nullish(),
});

const modelOutput = z
  .object({
    items: z.array(modelItem).optional(),
    sessions: z.array(modelSession).optional(),
  })
  .refine((o) => o.items !== undefined || o.sessions !== undefined, {
    message: "需要 items 或 sessions",
  });

type ModelItem = z.infer<typeof modelItem>;
type ModelSession = z.infer<typeof modelSession>;

/** Drops null members so the phrase matches `DuePhrase`; optionally drops the time. */
function toPhrase(
  p: NonNullable<ModelItem["due"]>,
  withTime: boolean,
): DuePhrase {
  const out: DuePhrase = {};
  if (p.date != null) out.date = p.date;
  if (p.weekOffset != null) out.weekOffset = p.weekOffset;
  if (p.week != null) out.week = p.week;
  if (p.weekday != null) out.weekday = p.weekday;
  if (p.dayOffset != null) out.dayOffset = p.dayOffset;
  if (withTime && p.time != null) out.time = p.time;
  return out;
}

function matchCourse(
  name: string | null | undefined,
  ctx: CaptureContext,
): { courseId: string | null; courseName: string | null; index: number } {
  const trimmed = name?.trim();
  if (!trimmed) return { courseId: null, courseName: null, index: -1 };
  const key = normalizeName(trimmed);
  const index = ctx.courses.findIndex((c) => normalizeName(c.name) === key);
  const hit = ctx.courses[index];
  return hit
    ? { courseId: hit.id, courseName: hit.name, index }
    : { courseId: null, courseName: trimmed, index: -1 };
}

function toCard(
  m: ModelItem,
  ctx: CaptureContext,
  fromImage: boolean,
): ItemCard | null {
  const title = (m.title ?? "").trim().slice(0, TITLE_MAX);
  if (!title) return null;

  const match = matchCourse(m.course, ctx);
  const cancelsClass = m.cancelsClass === true;
  const phrase = m.due ? toPhrase(m.due, !cancelsClass) : null;
  const resolved = resolveDue(phrase, ctx);

  let due = resolved.due;
  let skipSessionId: string | null = null;
  const course = ctx.courses[match.index];
  if (cancelsClass && course && due) {
    const date = utcMsToLocal(new Date(due).getTime(), ctx.tz);
    const onDay = course.sessions
      .filter((s) => s.weekday === date.weekday)
      .sort((a, b) => a.startTime.localeCompare(b.startTime))[0];
    const start = classStartOn(date.date, course.sessions, ctx.tz);
    if (onDay && start) {
      due = start;
      skipSessionId = onDay.id ?? null;
    }
  }

  const kind =
    m.kind === "assignment" || m.kind === "exam" ? m.kind : ("other" as const);
  const notes = m.notes?.trim().slice(0, NOTES_MAX) || null;
  return {
    kind,
    title,
    courseId: match.courseId,
    courseName: match.courseName,
    due,
    // Image only: a relative phrase, or the model saying the date header was not visible.
    needsConfirm: fromImage && (resolved.relative || m.dateUncertain === true),
    notes,
    cancelsClass,
    skipSessionId,
  };
}

function toSessionCard(m: ModelSession): SessionCard | null {
  const { weekday, start, end } = m;
  if (weekday == null || !Number.isInteger(weekday)) return null;
  if (weekday < 1 || weekday > 7) return null;
  if (!start || !end || !HHMM.test(start) || !HHMM.test(end)) return null;
  if (start >= end) return null;
  return {
    weekday,
    start,
    end,
    courseName: m.course?.trim() || null,
    location: m.room?.trim() || null,
  };
}

/** Model output to cards. Pure: no DB writes. Also the eval entry point. */
export async function extractCapture(
  input: CaptureInput,
  ctx: CaptureContext,
  call: CaptureCall,
): Promise<{ ok: true; data: CaptureResult } | AiFailure> {
  const fromImage = "image" in input;
  const user: ChatContent =
    "image" in input
      ? [
          { type: "text", text: "請擷取這張圖片。" },
          {
            type: "image_url",
            image_url: {
              url: `data:${input.image.mediaType};base64,${input.image.base64}`,
            },
          },
        ]
      : input.text;

  const r = await call({
    system: captureSystemPrompt(ctx),
    user,
    schema: modelOutput,
  });
  if (!r.ok) return r;

  if (r.data.sessions && r.data.sessions.length > 0) {
    const sessions = r.data.sessions
      .map(toSessionCard)
      .filter((s): s is SessionCard => s !== null);
    return {
      ok: true,
      data:
        sessions.length > 0
          ? { kind: "timetable", sessions }
          : { kind: "empty" },
    };
  }
  const items = (r.data.items ?? [])
    .map((m) => toCard(m, ctx, fromImage))
    .filter((c): c is ItemCard => c !== null);
  return {
    ok: true,
    data: items.length > 0 ? { kind: "item", items } : { kind: "empty" },
  };
}
