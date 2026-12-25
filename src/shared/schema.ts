import { z } from "zod";
import { MAX_ATTACHMENTS, MAX_PASTED_BYTES } from "./attachments";
import type { TronClassDownloadInput, TronClassSubmitInput } from "./tronclass";

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Input dates must exist on the calendar (2026-02-31 is refused). */
export const dateSchema = z.iso.date();
/** Saved dates only need the shape, so a file written before the check still loads. */
const savedDateSchema = z.string().regex(DATE);
export const timeSchema = z.string().regex(TIME);
const savedDueSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/);
/**
 * The models the student picks between: Gemini's Hydrogen is cheaper, Neon smarter; Antigravity
 * runs Google's agy CLI on the student's own Google account.
 */
export const modelSchema = z.enum([
  "gemini-4-hydrogen",
  "gemini-4-neon",
  "antigravity",
]);
/**
 * 思考程度: the levels Gemini takes for both models; xhigh is for hard, many-step work and costs
 * the most. Neither model can turn thinking off.
 */
export const thinkingSchema = z.enum(["low", "medium", "high", "xhigh"]);
/**
 * What the student picked among Antigravity's own options, by the option's category (its mode,
 * its thinking level), as agy names the values; agy's own default where none is picked.
 */
export const agyChoicesSchema = z.record(
  z.string().max(100),
  z.string().max(100),
);
const id = z.string().min(1);
const tronclassId = z.number().int().positive().optional();

/** Weekly repeat; `skip` lists occurrence dates left out of the series. */
export const repeatSchema = z.object({
  until: savedDateSchema.nullable(),
  skip: z.array(savedDateSchema),
});

export const eventSchema = z.object({
  id,
  title: z.string(),
  notes: z.string(),
  /** "YYYY-MM-DD"; for a repeat, the first occurrence. */
  date: savedDateSchema,
  /** "HH:MM" local wall-clock time. */
  start: timeSchema,
  end: timeSchema,
  repeat: repeatSchema.nullable(),
  courseId: id.nullable(),
  assignmentId: id.nullable(),
});

export const courseSchema = z.object({
  id,
  name: z.string(),
  folder: z.string(),
  /** The TronClass course this 課程 is linked to by 檢查 TronClass. */
  tronclassId,
});

const statusSchema = z.enum(["未完成", "已繳交"]);

export const assignmentSchema = z.object({
  id,
  courseId: id,
  title: z.string(),
  /** "YYYY-MM-DDTHH:MM" or null. */
  due: z.string().nullable(),
  description: z.string(),
  status: statusSchema,
  folder: z.string(),
  /** The TronClass homework activity this 作業 was imported from. */
  tronclassId,
  /** "YYYY-MM-DDTHH:MM": TronClass still takes it after 截止 (補繳) until then. */
  makeUpUntil: savedDueSchema.optional(),
});

const weekStartsOnSchema = z.union([z.literal(0), z.literal(1)]);
const slotMinutesSchema = z.union([
  z.literal(15),
  z.literal(30),
  z.literal(60),
]);

export const aiSettingsSchema = z.object({
  model: modelSchema,
  systemPrompt: z.string().nullable(),
  thinking: thinkingSchema,
  agy: agyChoicesSchema.default({}),
});

export const settingsSchema = z.object({
  weekStartsOn: weekStartsOnSchema,
  dayStart: timeSchema,
  dayEnd: timeSchema,
  slotMinutes: slotMinutesSchema,
  ai: aiSettingsSchema,
  workspaceRoot: z.string().nullable(),
});

/**
 * What 重新整理作業 remembers, kept in the data so 復原 undoes it with what it changed: TronClass
 * courses and 作業 the student deleted (never brought back), and new courses whose class times
 * are still to be put on the calendar.
 */
export const tronClassSyncSchema = z.object({
  deletedCourses: z.array(z.number()).default([]),
  deletedHomeworks: z.array(z.number()).default([]),
  classTimesPending: z.array(z.number()).default([]),
});

export const dataSchema = z.object({
  version: z.literal(6),
  events: z.array(eventSchema),
  courses: z.array(courseSchema),
  assignments: z.array(assignmentSchema),
  settings: settingsSchema,
  tronclassSync: tronClassSyncSchema,
});

/** Limits on what the student or the AI types, so one input cannot swell the data file. */
const nameText = z.string().max(500);
const longText = z.string().max(20000);

const repeatInputSchema = z.object({ until: dateSchema.nullable() }).nullable();

export const eventInputSchema = z.object({
  title: nameText,
  notes: longText,
  date: dateSchema,
  start: timeSchema,
  end: timeSchema,
  repeat: repeatInputSchema,
});

export const eventPatchSchema = eventInputSchema.partial();

export const scopeSchema = z.discriminatedUnion("mode", [
  z.object({ mode: z.literal("single"), occurrenceDate: dateSchema }),
  z.object({ mode: z.literal("all") }),
]);

export const settingsPatchSchema = settingsSchema
  .pick({ weekStartsOn: true, dayStart: true, dayEnd: true, slotMinutes: true })
  .partial();

export const aiSettingsPatchSchema = z
  .object({
    model: modelSchema,
    systemPrompt: z.string().max(20000).nullable(),
    thinking: thinkingSchema,
    agy: agyChoicesSchema,
  })
  .partial();

export const apiKeySchema = z.string().max(1000);
export const agentTextSchema = z.string().trim().min(1).max(20000);
/** A message's text; it may be empty only when the message carries attachments. */
export const agentMessageSchema = z.string().trim().max(20000);
export const entryIdSchema = z.string().min(1).max(200);
export const aiContextSchema = z
  .object({
    assignmentId: z.string().min(1).max(200),
    material: z
      .object({
        courseId: z.string().min(1).max(200),
        name: z.string().min(1).max(255),
      })
      .strict(),
  })
  .partial()
  .strict();

export const idSchema = id;

export const courseInputSchema = z.object({ name: nameText });

export const coursePatchSchema = courseInputSchema.partial();

/** `YYYY-MM-DDTHH:MM` with a date that exists on the calendar. */
const dueSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}T([01]\d|2[0-3]):[0-5]\d$/)
  .refine((due) => dateSchema.safeParse(due.slice(0, 10)).success)
  .nullable();

export const assignmentInputSchema = z.object({
  title: nameText,
  due: dueSchema.optional(),
  description: longText.optional(),
});

export const assignmentPatchSchema = z
  .object({
    title: nameText,
    due: dueSchema,
    description: longText,
    status: statusSchema,
  })
  .partial();

export const scheduleInputSchema = z.object({
  date: dateSchema,
  start: timeSchema,
  end: timeSchema.optional(),
});

/** A Windows drive path, a UNC path or a POSIX absolute path. */
const ABSOLUTE_PATH = /^([A-Za-z]:[\\/]|\\\\|\/)/;
const absolutePath = z.string().regex(ABSOLUTE_PATH, "absolute path");

/** A local file: network (UNC) paths are refused, so a file never leaves for a stranger's share. */
export const attachmentPathSchema = absolutePath
  .max(1000)
  .refine((p) => !/^(\\\\|\/\/)/.test(p), "local path");
export const attachmentPathsSchema = z
  .array(attachmentPathSchema)
  .max(MAX_ATTACHMENTS);

export const pastedInputSchema = z.object({
  bytes: z
    .instanceof(Uint8Array)
    .refine((b) => b.length > 0 && b.length <= MAX_PASTED_BYTES),
  name: z.string().max(260),
});

export const workspaceRootSchema = absolutePath.nullable();

export const classTimeInputSchema = z.object({
  date: dateSchema,
  start: timeSchema,
  end: timeSchema,
});

export const tronClassDownloadSchema = z.union([
  z.literal("all"),
  z.object({ courseId: id.max(200) }).strict(),
]) satisfies z.ZodType<TronClassDownloadInput>;

export const tronClassInputSchema = z.object({
  username: z.string().trim().min(1).max(200),
  password: z.string().min(1).max(500),
});

/** A plain file name: no folder part, not `.` or `..`, no drive. */
const fileNameSchema = z
  .string()
  .min(1)
  .max(260)
  .refine((n) => !/[\\/:]/.test(n) && n !== "." && n !== "..", "file name");

export const tronClassSubmitSchema = z
  .object({
    assignmentId: id.max(200),
    files: z.array(fileNameSchema).max(20),
    comment: z.string().max(1000),
  })
  .refine(
    (v) => v.files.length > 0 || v.comment.trim() !== "",
    "nothing to submit",
  ) satisfies z.ZodType<TronClassSubmitInput>;
