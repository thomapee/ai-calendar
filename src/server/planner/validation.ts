import { z } from "zod";
import { ICS_MAX_BYTES, ICS_TOO_BIG } from "@/lib/calendar";

export type ActionResult<T = void> =
  { ok: true; data: T } | { ok: false; error: string };

export const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const END_BEFORE_START = "結束時間必須晚於開始時間";
const BAD_INPUT = "輸入無效";
const BAD_TIME = "時間格式不正確";

const time = z.string({ error: BAD_TIME }).regex(HHMM, BAD_TIME);
const date = z
  .string({ error: "日期格式不正確" })
  .regex(DATE, "日期格式不正確")
  .refine(
    (v) => {
      const d = new Date(`${v}T00:00:00Z`);
      return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
    },
    { message: "日期格式不正確" },
  );
const weekday = z
  .number({ error: "星期不正確" })
  .int("星期不正確")
  .min(1, "星期不正確")
  .max(7, "星期不正確");
const nameField = (error: string) =>
  z.string({ error }).min(1, error).max(40, error);

const timeRange = z
  .object({ startTime: time, endTime: time }, { error: BAD_INPUT })
  .refine((v) => v.endTime > v.startTime, {
    message: END_BEFORE_START,
    path: ["endTime"],
  });

export const courseInput = z.object(
  {
    name: nameField("名稱需為 1–40 個字"),
    code: z
      .string({ error: "課程代碼不正確" })
      .max(20, "課程代碼最多 20 字")
      .optional(),
    color: z
      .string({ error: "顏色格式不正確" })
      .regex(/^#[0-9a-fA-F]{6}$/, "顏色格式不正確"),
  },
  { error: BAD_INPUT },
);

export const sessionInput = z
  .object(
    {
      courseId: z.string({ error: "請選擇課程" }).min(1, "請選擇課程"),
      weekday,
      location: z
        .string({ error: "地點不正確" })
        .max(40, "地點最多 40 字")
        .optional(),
    },
    { error: BAD_INPUT },
  )
  .and(timeRange);

export const commitmentInput = z
  .object(
    {
      title: nameField("名稱需為 1–40 個字"),
      kind: z.enum(["job", "club", "other"], { error: "類型不正確" }),
      weekday,
    },
    { error: BAD_INPUT },
  )
  .and(timeRange);

const WINDOWS_BAD = "可讀書時段格式不正確";
const studyWindow = z
  .object({ start: time, end: time }, { error: WINDOWS_BAD })
  .refine((w) => w.end > w.start, {
    message: END_BEFORE_START,
    path: ["end"],
  })
  .nullable();

export const settingsInput = z
  .object(
    {
      semesterStart: date,
      semesterEnd: date,
      studyWindows: z.object(
        {
          "1": studyWindow,
          "2": studyWindow,
          "3": studyWindow,
          "4": studyWindow,
          "5": studyWindow,
          "6": studyWindow,
          "7": studyWindow,
        },
        { error: WINDOWS_BAD },
      ),
    },
    { error: BAD_INPUT },
  )
  .refine((s) => s.semesterEnd > s.semesterStart, {
    message: "學期結束日必須晚於開始日",
    path: ["semesterEnd"],
  });

export const classSkipInput = z.object(
  { sessionId: z.string({ error: BAD_INPUT }).min(1, BAD_INPUT), date },
  { error: BAD_INPUT },
);

export const idInput = z.string({ error: BAD_INPUT }).min(1, BAD_INPUT);

export const ISO_INSTANT =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/;
/** ISO-8601 instant with an explicit `Z` or `±hh:mm` offset. */
export const isoInstant = z
  .string({ error: "時間格式不正確" })
  .regex(ISO_INSTANT, "時間格式不正確")
  .refine((v) => !Number.isNaN(Date.parse(v)), { message: "時間格式不正確" });

const itemCourseId = z.string({ error: "請選擇課程" }).min(1, "請選擇課程");
const itemNotes = z
  .string({ error: "備註不正確" })
  .max(2000, "備註最多 2000 字");
/** Largest estimate of an item, for the form and the agent alike. */
export const ESTIMATE_MAX_MINUTES = 6000;
const itemEstimate = z
  .number({ error: "預估時間需為 5–6000 分鐘" })
  .int("預估時間需為 5–6000 分鐘")
  .min(5, "預估時間需為 5–6000 分鐘")
  .max(ESTIMATE_MAX_MINUTES, "預估時間需為 5–6000 分鐘");

export const itemInput = z.object(
  {
    kind: z.enum(["assignment", "exam", "other"], { error: "類型不正確" }),
    title: z
      .string({ error: "標題需為 1–120 個字" })
      .min(1, "標題需為 1–120 個字")
      .max(120, "標題需為 1–120 個字"),
    courseId: itemCourseId.optional(),
    due: isoInstant.optional(),
    notes: itemNotes.optional(),
    estimateMinutes: itemEstimate.optional(),
  },
  { error: BAD_INPUT },
);

/** Like `itemInput` but every field is optional and the clearable ones accept `null`. */
const itemPatch = itemInput
  .partial()
  .extend({
    courseId: itemCourseId.nullable().optional(),
    due: isoInstant.nullable().optional(),
    notes: itemNotes.nullable().optional(),
    estimateMinutes: itemEstimate.nullable().optional(),
  })
  .refine((p) => Object.values(p).some((v) => v !== undefined), {
    message: "沒有要更新的內容",
  });

export const itemPatchInput = z.object(
  { id: idInput, patch: itemPatch },
  { error: BAD_INPUT },
);

export const itemStatusInput = z.object(
  {
    id: idInput,
    status: z.enum(["open", "done", "dropped"], { error: BAD_INPUT }),
  },
  { error: BAD_INPUT },
);

export const stepInput = z.object(
  {
    itemId: idInput,
    title: z
      .string({ error: "步驟需為 1–80 個字" })
      .min(1, "步驟需為 1–80 個字")
      .max(80, "步驟需為 1–80 個字"),
    minutes: z
      .number({ error: "步驟時間需為 5–600 分鐘" })
      .int("步驟時間需為 5–600 分鐘")
      .min(5, "步驟時間需為 5–600 分鐘")
      .max(600, "步驟時間需為 5–600 分鐘"),
  },
  { error: BAD_INPUT },
);

export const stepStatusInput = z.object(
  {
    id: idInput,
    status: z.enum(["todo", "done", "dropped"], { error: BAD_INPUT }),
  },
  { error: BAD_INPUT },
);

export const blockInput = z.object(
  {
    itemId: idInput,
    stepId: idInput.optional(),
    start: isoInstant,
    end: isoInstant,
    confirmed: z.boolean({ error: BAD_INPUT }).default(false),
  },
  { error: BAD_INPUT },
);

export const moveBlockInput = z.object(
  {
    blockId: idInput,
    start: isoInstant,
    end: isoInstant,
    confirmed: z.boolean({ error: BAD_INPUT }).default(false),
  },
  { error: BAD_INPUT },
);

export const blockStatusInput = z.object(
  {
    id: idInput,
    // Back to "planned" is not allowed: it would skip the placement checks.
    status: z.enum(["done", "missed", "cancelled"], { error: "狀態不正確" }),
  },
  { error: BAD_INPUT },
);

export const resolveOverdueInput = z.object(
  {
    blockId: idInput,
    action: z.enum(["reschedule", "drop", "done"], { error: "動作不正確" }),
  },
  { error: BAD_INPUT },
);

export const closeCheckinInput = z.object(
  {
    blockIds: z
      .array(idInput, { error: BAD_INPUT })
      .max(500, "一次最多處理 500 個時段"),
    today: date,
  },
  { error: BAD_INPUT },
);

/** For actions that take no argument. */
export const noInput = z.undefined({ error: BAD_INPUT });

export type CourseInput = z.infer<typeof courseInput>;
export type SessionInput = z.infer<typeof sessionInput>;
export type CommitmentInput = z.infer<typeof commitmentInput>;
export type SettingsInput = z.infer<typeof settingsInput>;
export type ItemInput = z.infer<typeof itemInput>;
export type ItemPatch = z.infer<typeof itemPatch>;
export type StepInput = z.infer<typeof stepInput>;
export type BlockInput = z.infer<typeof blockInput>;
export type MoveBlockInput = z.infer<typeof moveBlockInput>;

const BAD_LABEL = "名稱需為 1–40 個字";
const BAD_URL = "網址格式不正確";

const sourceLabel = z
  .string({ error: BAD_LABEL })
  .min(1, BAD_LABEL)
  .max(40, BAD_LABEL);
const sourceUrl = z.string({ error: BAD_URL }).refine((v) => {
  try {
    const u = new URL(v);
    return (
      ["http:", "https:", "webcal:"].includes(u.protocol) && u.hostname !== ""
    );
  } catch {
    return false;
  }
}, BAD_URL);
const fileText = z
  .string({ error: BAD_INPUT })
  .refine((v) => new TextEncoder().encode(v).length <= ICS_MAX_BYTES, {
    message: ICS_TOO_BIG,
  });

export const sourceInput = z
  .object(
    {
      label: sourceLabel,
      role: z.enum(["busy", "deadlines"], { error: "類型不正確" }),
      url: sourceUrl.optional(),
      fileText: fileText.optional(),
    },
    { error: BAD_INPUT },
  )
  .refine((v) => (v.url === undefined) !== (v.fileText === undefined), {
    message: "請提供網址或檔案其中一項",
  });

export const reuploadInput = z.object(
  { id: idInput, fileText },
  { error: BAD_INPUT },
);

export type SourceInput = z.infer<typeof sourceInput>;

const CAPTURE_EMPTY = "請貼上文字或圖片";
const IMAGE_MAX_BYTES = 4 * 1024 * 1024;

function decodedBytes(base64: string): number {
  const padding = base64.endsWith("==") ? 2 : base64.endsWith("=") ? 1 : 0;
  return Math.floor((base64.length * 3) / 4) - padding;
}

/** Exactly one of `text` (trimmed, 1-5000 chars) or `image` (PNG/JPEG/WebP, at most 4 MB decoded). */
export const captureRequest = z
  .object(
    {
      text: z.string({ error: CAPTURE_EMPTY }).trim().optional(),
      image: z
        .object(
          {
            mediaType: z.enum(["image/png", "image/jpeg", "image/webp"], {
              error: "只支援 PNG、JPEG、WebP 圖片",
            }),
            base64: z
              .string({ error: BAD_INPUT })
              .min(1, BAD_INPUT)
              .refine((v) => decodedBytes(v) <= IMAGE_MAX_BYTES, {
                message: "圖片太大（上限 4 MB）",
              }),
          },
          { error: BAD_INPUT },
        )
        .optional(),
    },
    { error: CAPTURE_EMPTY },
  )
  .superRefine((v, ctx) => {
    const hasText = v.text !== undefined && v.text !== "";
    if (hasText === (v.image !== undefined)) {
      ctx.addIssue({ code: "custom", message: CAPTURE_EMPTY });
    } else if (v.text !== undefined && v.text.length > 5000) {
      ctx.addIssue({ code: "custom", message: "文字太長（上限 5000 字）" });
    }
  })
  .transform((v) => (v.image ? { image: v.image } : { text: v.text ?? "" }));

export type CaptureRequest = z.infer<typeof captureRequest>;

/** An item card the student confirmed; a skip pair turns it into a class skip instead of an item. */
export const confirmItemsInput = z.object(
  {
    draftId: idInput,
    items: z
      .array(
        itemInput
          .extend({
            skipSessionId: idInput.optional(),
            skipDate: date.optional(),
          })
          .refine(
            (i) =>
              (i.skipSessionId === undefined) === (i.skipDate === undefined),
            { message: BAD_INPUT },
          ),
        { error: BAD_INPUT },
      )
      .min(1, BAD_INPUT)
      .max(50, BAD_INPUT),
  },
  { error: BAD_INPUT },
);

/** The reviewed steps of a split draft: 2 or more, each as `stepInput` allows. */
export const confirmSplitInput = z.object(
  {
    draftId: idInput,
    steps: z
      .array(stepInput.omit({ itemId: true }), { error: BAD_INPUT })
      .min(2, "至少需要 2 個步驟")
      .max(50, BAD_INPUT),
  },
  { error: BAD_INPUT },
);

export const removeCardInput = z.object(
  {
    draftId: idInput,
    index: z.number({ error: BAD_INPUT }).int(BAD_INPUT).min(0, BAD_INPUT),
  },
  { error: BAD_INPUT },
);

const BAD_PERIOD = "節次時間不正確";

/** One reviewed timetable row. */
export const timetableRowInput = z
  .object(
    {
      courseName: z
        .string({ error: "名稱需為 1–40 個字" })
        .trim()
        .min(1, "名稱需為 1–40 個字")
        .max(40, "名稱需為 1–40 個字"),
      weekday,
      start: time,
      end: time,
      location: z
        .string({ error: "地點不正確" })
        .trim()
        .nullable()
        .transform((v) => (v ? v.slice(0, 40).trim() || null : null)),
    },
    { error: BAD_INPUT },
  )
  .refine((r) => r.end > r.start, { message: BAD_PERIOD, path: ["end"] });

export const confirmTimetableInput = z.object(
  {
    draftId: idInput,
    rows: z
      .array(timetableRowInput, { error: BAD_INPUT })
      .min(1, BAD_INPUT)
      .max(100, BAD_INPUT),
  },
  { error: BAD_INPUT },
);

export type TimetableRow = z.infer<typeof timetableRowInput>;
