import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
import { z } from "zod";
import {
  ActionError,
  addAssignment,
  addClassTime,
  addCourse,
  addEvent,
  addSteps,
  deleteAssignment,
  deleteCourse,
  deleteEvent,
  deleteStep,
  scheduleStep,
  updateAssignment,
  updateCourse,
  updateEvent,
  updateStep,
} from "../../actions";
import {
  dayOfWeek,
  occurrencesInWeek,
  shiftSeriesDate,
  weekStart,
} from "../../../shared/calendar";
import { APP_TOOL_LABELS } from "../../../shared/agent";
import {
  assignmentInputSchema,
  assignmentPatchSchema,
  classTimeInputSchema,
  courseInputSchema,
  coursePatchSchema,
  dateSchema,
  eventInputSchema,
  eventPatchSchema,
  idSchema,
  scheduleInputSchema,
  stepInputSchema,
  stepPatchSchema,
} from "../../../shared/schema";
import type { CalendarEvent, Scope } from "../../../shared/types";
import { aiChanges, appTool } from "./define";
import type { AppToolDeps } from "./index";

const WEEKDAYS = "日一二三四五六";

const DATE_HELP =
  "Dates are YYYY-MM-DD, times HH:MM in 24-hour local time, due dates YYYY-MM-DDTHH:MM.";

/** "2026-11-25（三）14:00–16:00". */
function when(e: Pick<CalendarEvent, "date" | "start" | "end">): string {
  return `${e.date}（${WEEKDAYS[dayOfWeek(e.date)]}）${e.start}–${e.end}`;
}

/** Drops the keys the model left out, so a patch never overwrites a field with `undefined`. */
function patchOf<T extends Record<string, unknown>>(fields: T): Partial<T> {
  return Object.fromEntries(
    Object.entries(fields).filter(([, v]) => v !== undefined),
  ) as Partial<T>;
}

const scopeField = z
  .enum(["single", "all"])
  .describe(
    '"single" changes only the occurrence on occurrenceDate of a repeating event; "all" changes the whole event.',
  );
const occurrenceField = dateSchema
  .optional()
  .describe(
    "The date of the occurrence (YYYY-MM-DD) to change; required for scope single on a repeating event.",
  );

/**
 * "single" on a repeating 行程 needs the date, and is refused without it rather than applied to
 * the whole series. A one-off 行程 has no occurrences, so "single" means the 行程 itself.
 */
function scopeOf(
  events: readonly CalendarEvent[],
  id: string,
  scope: "single" | "all",
  occurrenceDate: string | undefined,
): Scope {
  const event = events.find((e) => e.id === id);
  if (scope === "all" || !event?.repeat) return { mode: "all" };
  if (!occurrenceDate) throw new ActionError("只改這次需要指定日期");
  if (!happensOn(event, occurrenceDate))
    throw new ActionError("這天沒有這個行程");
  return { mode: "single", occurrenceDate };
}

/** Whether `event` has an occurrence on `date`. */
function happensOn(event: CalendarEvent, date: string): boolean {
  return occurrencesInWeek([event], weekStart(date, 0)).some(
    (o) => o.occurrenceDate === date,
  );
}

export function changeTools(deps: AppToolDeps): ToolDefinition[] {
  const { disk } = deps;
  const ai = aiChanges(deps.store);
  const data = () => deps.store.data;
  const eventById = (id: string) => data().events.find((e) => e.id === id);
  const assignment = (id: string) =>
    data().assignments.find((a) => a.id === id);
  const stepTitle = (id: string) =>
    data()
      .assignments.flatMap((a) => a.steps)
      .find((s) => s.id === id)?.title ?? "";

  const tool = <S extends z.ZodType>(
    name: string,
    description: string,
    params: S,
    run: (args: z.infer<S>) => Promise<string>,
  ) =>
    appTool({ name, label: APP_TOOL_LABELS[name]!, description, params, run });

  return [
    tool(
      "add_event",
      `Add an event to the student's calendar. ${DATE_HELP} Set repeat to {"until": date or null} for a weekly repeat starting on date. categoryId is optional (ids from read_courses).`,
      eventInputSchema.partial({ categoryId: true, notes: true, repeat: true }),
      async (a) => {
        const id = await addEvent(ai, {
          ...a,
          categoryId: a.categoryId ?? null,
          notes: a.notes ?? "",
          repeat: a.repeat ?? null,
        });
        const e = eventById(id)!;
        return `已新增行程「${e.title}」${when(e)}${e.repeat ? "，每週重複" : ""}（id: ${id}）`;
      },
    ),
    tool(
      "update_event",
      `Change an event; give only the fields to change. Ids come from read_calendar. For a repeating event use scope "single" with occurrenceDate to change one week only (date, start and end then describe the new one-off event), or scope "all" for the whole series (when moving it to another day, also give occurrenceDate: the week you are moving from, and date: where that week goes; the whole series shifts by the same days). ${DATE_HELP}`,
      z.object({
        id: idSchema,
        scope: scopeField,
        occurrenceDate: occurrenceField,
        ...eventPatchSchema.shape,
      }),
      async ({ id, scope, occurrenceDate, ...fields }) => {
        const where = scopeOf(data().events, id, scope, occurrenceDate);
        const patch = patchOf(fields);
        const current = eventById(id);
        // As the UI's 全部: moving one week's date moves the whole series by as many days.
        if (
          where.mode === "all" &&
          current?.repeat &&
          patch.date !== undefined &&
          patch.repeat !== null
        ) {
          if (!occurrenceDate)
            throw new ActionError(
              "改整個重複行程的日期時，要用 occurrenceDate 說明是從哪一次移過去",
            );
          if (!happensOn(current, occurrenceDate))
            throw new ActionError("這天沒有這個行程");
          patch.date = shiftSeriesDate(
            current.date,
            occurrenceDate,
            patch.date,
          );
        }
        const before = new Set(data().events.map((e) => e.id));
        await updateEvent(ai, id, patch, where);
        const e =
          data().events.find((x) => !before.has(x.id)) ?? eventById(id)!;
        return `已修改行程「${e.title}」${when(e)}（id: ${e.id}）`;
      },
    ),
    tool(
      "delete_event",
      'Delete an event. Ids come from read_calendar. Use scope "single" with occurrenceDate to remove one week of a repeating event, or "all" to delete the whole event.',
      z.object({
        id: idSchema,
        scope: scopeField,
        occurrenceDate: occurrenceField,
      }),
      async ({ id, scope, occurrenceDate }) => {
        const where = scopeOf(data().events, id, scope, occurrenceDate);
        const title = eventById(id)?.title ?? "";
        await deleteEvent(ai, id, where);
        return where.mode === "single"
          ? `已刪除行程「${title}」在 ${where.occurrenceDate} 的這一次`
          : `已刪除行程「${title}」`;
      },
    ),
    tool(
      "add_course",
      "Add a course. color is an optional #RRGGBB.",
      courseInputSchema,
      async (a) => {
        const id = await addCourse(ai, patchOf(a) as typeof a, disk);
        return `已新增課程「${data().courses.find((c) => c.id === id)!.name}」（id: ${id}）`;
      },
    ),
    tool(
      "update_course",
      "Change a course's name or color (#RRGGBB). Ids come from read_courses.",
      z.object({ id: idSchema, ...coursePatchSchema.shape }),
      async ({ id, ...fields }) => {
        await updateCourse(ai, id, patchOf(fields), disk);
        return `已修改課程「${data().courses.find((c) => c.id === id)!.name}」（id: ${id}）`;
      },
    ),
    tool(
      "delete_course",
      "Delete a course with its assignments and linked events (its folder stays on disk). Ids come from read_courses.",
      z.object({ id: idSchema }),
      async ({ id }) => {
        const name = data().courses.find((c) => c.id === id)?.name ?? "";
        await deleteCourse(ai, id);
        return `已刪除課程「${name}」`;
      },
    ),
    tool(
      "add_class_time",
      `Add a weekly class time for a course: a repeating event starting on date. courseId comes from read_courses. ${DATE_HELP}`,
      z.object({ courseId: idSchema, ...classTimeInputSchema.shape }),
      async ({ courseId, ...time }) => {
        const id = await addClassTime(ai, courseId, time);
        const e = eventById(id)!;
        return `已新增每週上課時間「${e.title}」${when(e)}（id: ${id}）`;
      },
    ),
    tool(
      "add_assignment",
      `Add an assignment to a course. courseId comes from read_courses; due is optional. ${DATE_HELP}`,
      z.object({ courseId: idSchema, ...assignmentInputSchema.shape }),
      async ({ courseId, ...fields }) => {
        const id = await addAssignment(ai, courseId, fields, disk);
        const a = assignment(id)!;
        return `已新增作業「${a.title}」${a.due ? `，截止 ${a.due.replace("T", " ")}` : ""}（id: ${id}）`;
      },
    ),
    tool(
      "update_assignment",
      `Change an assignment; give only the fields to change. status is 未完成 or 已繳交; due is YYYY-MM-DDTHH:MM or null. Ids come from read_courses.`,
      z.object({ id: idSchema, ...assignmentPatchSchema.shape }),
      async ({ id, ...fields }) => {
        await updateAssignment(ai, id, patchOf(fields), disk);
        const a = assignment(id)!;
        return `已修改作業「${a.title}」（${a.status}，id: ${id}）`;
      },
    ),
    tool(
      "delete_assignment",
      "Delete an assignment and the events planned for it (its folder stays on disk). Ids come from read_courses.",
      z.object({ id: idSchema }),
      async ({ id }) => {
        const title = assignment(id)?.title ?? "";
        await deleteAssignment(ai, id);
        return `已刪除作業「${title}」`;
      },
    ),
    tool(
      "add_steps",
      "Add 1-30 steps to an assignment in one go; minutes is the estimated time (optional). assignmentId comes from read_courses.",
      z.object({
        assignmentId: idSchema,
        steps: z.array(stepInputSchema).min(1).max(30),
      }),
      async ({ assignmentId, steps }) => {
        const ids = await addSteps(
          ai,
          assignmentId,
          steps.map(patchOf) as typeof steps,
        );
        const list = ids
          .map((id, i) => `「${steps[i]!.title.trim()}」（id: ${id}）`)
          .join("、");
        return `已新增 ${ids.length} 個步驟到「${assignment(assignmentId)!.title}」：${list}`;
      },
    ),
    tool(
      "update_step",
      "Change a step: title, minutes (estimate or null) or done. Ids come from read_courses.",
      z.object({ id: idSchema, ...stepPatchSchema.shape }),
      async ({ id, ...fields }) => {
        await updateStep(ai, id, patchOf(fields));
        return `已修改步驟「${stepTitle(id)}」（id: ${id}）`;
      },
    ),
    tool(
      "delete_step",
      "Delete a step and the events planned for it. Ids come from read_courses.",
      z.object({ id: idSchema }),
      async ({ id }) => {
        const title = stepTitle(id);
        await deleteStep(ai, id);
        return `已刪除步驟「${title}」`;
      },
    ),
    tool(
      "schedule_step",
      `Put a step on the calendar as an event as long as its estimate (1 hour without one). id is the step's id from read_courses. ${DATE_HELP}`,
      z.object({ id: idSchema, ...scheduleInputSchema.shape }),
      async ({ id, ...slot }) => {
        const eventId = await scheduleStep(ai, id, slot);
        const e = eventById(eventId)!;
        return `已安排步驟「${stepTitle(id)}」${when(e)}（行程 id: ${eventId}）`;
      },
    ),
  ];
}
