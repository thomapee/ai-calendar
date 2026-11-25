import { z } from "zod";
import { MAX_ATTACHMENTS, MAX_PASTED_BYTES } from "./attachments";
import { ABSOLUTE_PATH } from "./paths";
import type { TronClassSubmitInput } from "./tronclass";
import type { Data } from "./types";

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Input dates must exist on the calendar (2026-02-31 is refused). */
export const dateSchema = z.iso.date();
/** Saved dates only need the shape, so a file written before the check still loads. */
const savedDateSchema = z.string().regex(DATE);
export const timeSchema = z.string().regex(TIME);
export const thinkingSchema = z.enum(["off", "low", "medium", "high"]);
const id = z.string().min(1);
const tronclassId = z.number().int().positive().optional();

export const categorySchema = z.object({
  id,
  name: z.string(),
  color: z.string(),
});

export const eventSchema = z.object({
  id,
  title: z.string(),
  categoryId: id.nullable(),
  notes: z.string(),
  date: savedDateSchema,
  start: timeSchema,
  end: timeSchema,
  repeat: z
    .object({
      until: savedDateSchema.nullable(),
      skip: z.array(savedDateSchema),
    })
    .nullable(),
  courseId: id.nullable(),
  assignmentId: id.nullable(),
  stepId: id.nullable(),
});

export const dataSchema = z.object({
  version: z.literal(4),
  categories: z.array(categorySchema),
  events: z.array(eventSchema),
  courses: z.array(
    z.object({
      id,
      name: z.string(),
      color: z.string(),
      folder: z.string(),
      tronclassId,
    }),
  ),
  assignments: z.array(
    z.object({
      id,
      courseId: id,
      title: z.string(),
      due: z.string().nullable(),
      description: z.string(),
      status: z.enum(["未完成", "已繳交"]),
      folder: z.string(),
      steps: z.array(
        z.object({
          id,
          title: z.string(),
          minutes: z.number().nullable(),
          done: z.boolean(),
        }),
      ),
      tronclassId,
    }),
  ),
  settings: z.object({
    weekStartsOn: z.union([z.literal(0), z.literal(1)]),
    dayStart: timeSchema,
    dayEnd: timeSchema,
    slotMinutes: z.union([z.literal(15), z.literal(30), z.literal(60)]),
    ai: z.object({
      provider: z.string(),
      model: z.string(),
      systemPrompt: z.string().nullable(),
      thinking: thinkingSchema,
    }),
    workspaceRoot: z.string().nullable(),
  }),
  tronclassSync: z.object({
    courses: z.array(z.number()),
    homeworks: z.record(
      z.string(),
      z.object({
        title: z.string(),
        due: z.string().nullable(),
        description: z.string(),
        submitted: z.boolean(),
      }),
    ),
    scheduled: z.array(z.number()),
  }),
}) satisfies z.ZodType<Data>;

const repeatInputSchema = z.object({ until: dateSchema.nullable() }).nullable();

export const eventInputSchema = z.object({
  title: z.string(),
  categoryId: id.nullable(),
  notes: z.string(),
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

export const categoryInputSchema = z.object({ name: z.string() });

export const categoryPatchSchema = categoryInputSchema.partial();

export const settingsPatchSchema = z
  .object({
    weekStartsOn: z.union([z.literal(0), z.literal(1)]),
    dayStart: timeSchema,
    dayEnd: timeSchema,
    slotMinutes: z.union([z.literal(15), z.literal(30), z.literal(60)]),
  })
  .partial();

export const providerSchema = z.enum([
  "google",
  "openai",
  "anthropic",
  "openrouter",
]);
export const aiSettingsPatchSchema = z
  .object({
    provider: providerSchema,
    model: z.string().min(1).max(200),
    systemPrompt: z.string().max(20000).nullable(),
    thinking: thinkingSchema,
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
    range: z
      .object({ date: dateSchema, start: timeSchema, end: timeSchema })
      .strict(),
  })
  .partial()
  .strict();

export const idSchema = id;

export const courseInputSchema = z.object({ name: z.string() });

export const coursePatchSchema = courseInputSchema.partial();

/** `YYYY-MM-DDTHH:MM` with a date that exists on the calendar. */
const dueSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}T([01]\d|2[0-3]):[0-5]\d$/)
  .refine((due) => dateSchema.safeParse(due.slice(0, 10)).success)
  .nullable();
const minutesSchema = z.number().int().min(1).max(1440).nullable();

export const assignmentInputSchema = z.object({
  title: z.string(),
  due: dueSchema.optional(),
  description: z.string().optional(),
});

export const assignmentPatchSchema = z
  .object({
    title: z.string(),
    due: dueSchema,
    description: z.string(),
    status: z.enum(["未完成", "已繳交"]),
  })
  .partial();

export const stepInputSchema = z.object({
  title: z.string(),
  minutes: minutesSchema.optional(),
});

export const stepPatchSchema = z
  .object({ title: z.string(), minutes: minutesSchema, done: z.boolean() })
  .partial();

export const scheduleInputSchema = z.object({
  date: dateSchema,
  start: timeSchema,
});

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

export const relinkInputSchema = z.object({
  kind: z.enum(["課程", "作業"]),
  path: absolutePath,
});

export const workspaceRootSchema = absolutePath.nullable();

export const classTimeInputSchema = z.object({
  date: dateSchema,
  start: timeSchema,
  end: timeSchema,
});

/** TronClass school origin: must resolve to https:// with a non-empty host. */
export const tronClassUrlSchema = z
  .string()
  .trim()
  .min(1)
  .max(500)
  .refine((raw) => {
    if (/^(javascript|data|file|vbscript):/i.test(raw)) return false;
    try {
      const u = new URL(
        /^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`,
      );
      return u.protocol === "https:" && u.hostname.includes(".");
    } catch {
      return false;
    }
  }, "invalid TronClass URL");

export const tronClassInputSchema = z.object({
  baseUrl: tronClassUrlSchema,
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
