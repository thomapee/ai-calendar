import { z } from "zod";

export type ActionResult<T = void> =
  { ok: true; data: T } | { ok: false; error: string };

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const END_BEFORE_START = "結束時間必須晚於開始時間";

const time = z.string().regex(HHMM, "時間格式必須為 HH:mm");
const date = z.string().regex(DATE, "日期格式必須為 YYYY-MM-DD");
const weekday = z.number().int().min(1).max(7);

const timeShape = { startTime: time, endTime: time };
const endsAfterStart = (v: { startTime: string; endTime: string }) =>
  v.endTime > v.startTime;
const rangeIssue = { message: END_BEFORE_START, path: ["endTime"] };

export const timeRange = z.object(timeShape).refine(endsAfterStart, rangeIssue);

export const courseInput = z.object({
  name: z.string().min(1, "請輸入課程名稱").max(40, "課程名稱最多 40 字"),
  code: z.string().max(20, "課程代碼最多 20 字").optional(),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/, "顏色格式必須為 #rrggbb"),
});

export const sessionInput = z
  .object({
    courseId: z.string().min(1),
    weekday,
    ...timeShape,
    location: z.string().max(40, "地點最多 40 字").optional(),
  })
  .refine(endsAfterStart, rangeIssue);

export const commitmentInput = z
  .object({
    title: z.string().min(1, "請輸入名稱").max(40, "名稱最多 40 字"),
    kind: z.enum(["job", "club", "other"]),
    weekday,
    ...timeShape,
  })
  .refine(endsAfterStart, rangeIssue);

const studyWindow = z
  .object({ start: time, end: time })
  .refine((w) => w.end > w.start, {
    message: END_BEFORE_START,
    path: ["end"],
  })
  .nullable();

export const settingsInput = z
  .object({
    semesterStart: date,
    semesterEnd: date,
    studyWindows: z.object({
      "1": studyWindow,
      "2": studyWindow,
      "3": studyWindow,
      "4": studyWindow,
      "5": studyWindow,
      "6": studyWindow,
      "7": studyWindow,
    }),
  })
  .refine((s) => s.semesterEnd > s.semesterStart, {
    message: "學期結束日必須晚於開始日",
    path: ["semesterEnd"],
  });

export type CourseInput = z.infer<typeof courseInput>;
export type SessionInput = z.infer<typeof sessionInput>;
export type CommitmentInput = z.infer<typeof commitmentInput>;
export type SettingsInput = z.infer<typeof settingsInput>;
