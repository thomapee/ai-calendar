import { z } from "zod";
import type { Data } from "./types";

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

export const dateSchema = z.string().regex(DATE);
export const timeSchema = z.string().regex(TIME);
const id = z.string().min(1);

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
  date: dateSchema,
  start: timeSchema,
  end: timeSchema,
  repeat: z
    .object({ until: dateSchema.nullable(), skip: z.array(dateSchema) })
    .nullable(),
  courseId: id.nullable(),
  assignmentId: id.nullable(),
  stepId: id.nullable(),
});

export const dataSchema = z.object({
  version: z.literal(1),
  categories: z.array(categorySchema),
  events: z.array(eventSchema),
  courses: z.array(
    z.object({ id, name: z.string(), color: z.string(), folder: z.string() }),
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
      thinking: z.string(),
    }),
    workspaceRoot: z.string().nullable(),
  }),
}) satisfies z.ZodType<Data>;
