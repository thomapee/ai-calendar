import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
import { z } from "zod";
import {
  ActionError,
  addAssignment,
  addClassTimes,
  addCourse,
  addEvents,
  addSteps,
  BAD_INPUT,
  deleteAssignment,
  deleteCourse,
  deleteEvents,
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
  WEEKDAYS,
  weekStart,
} from "../../../shared/calendar";
import { APP_TOOL_LABELS } from "../../../shared/agent";
import type { CalendarEvent, EventInput, Scope } from "../../../shared/types";
import { aiChanges, appTool } from "./define";
import type { AppToolDeps } from "./index";

/*
 * What the model sees of each tool is kept short on purpose (see size.test.ts): formats are
 * said once per tool, and the actions check every value.
 */

const FORMATS = "Dates YYYY-MM-DD, times HH:MM.";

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

const classTime = z.object({
  date: z.string(),
  start: z.string(),
  end: z.string(),
});

const newEvent = z.object({
  title: z.string(),
  date: z.string(),
  start: z.string(),
  end: z.string(),
  notes: z.string().optional(),
  categoryId: z.string().optional(),
  repeat: z.object({ until: z.string().optional() }).optional(),
});

/** An event the model described, as the action takes it. */
function eventInput(e: z.infer<typeof newEvent>): EventInput {
  return {
    title: e.title,
    date: e.date,
    start: e.start,
    end: e.end,
    notes: e.notes ?? "",
    categoryId: e.categoryId || null,
    repeat: e.repeat ? { until: e.repeat.until ?? null } : null,
  };
}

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
      `Add 1-100 events. ${FORMATS} repeat {until?}: weekly from date, no until = forever. categoryId from the 類別 line of <context>.`,
      z.object({ events: z.array(newEvent).min(1).max(100) }),
      async ({ events }) => {
        const ids = await addEvents(ai, events.map(eventInput));
        const lines = ids.map((id) => {
          const e = eventById(id)!;
          return `「${e.title}」${when(e)}${e.repeat ? "，每週重複" : ""}（id: ${id}）`;
        });
        return ids.length === 1
          ? `已新增行程${lines[0]}`
          : [
              `已新增 ${ids.length} 個行程：`,
              ...lines.map((l) => `- ${l}`),
            ].join("\n");
      },
    ),
    tool(
      "update_event",
      `Change one event, only changed fields. ${FORMATS} Repeating: "single" + occurrenceDate changes that week only; "all" changes the series (to move it to another day give occurrenceDate, the week moved from, and date, where it goes). repeat: null stops a weekly repeat; categoryId "" clears the 類別.`,
      z.object({
        id: z.string(),
        scope: z.enum(["single", "all"]),
        occurrenceDate: z.string().optional(),
        title: z.string().optional(),
        date: z.string().optional(),
        start: z.string().optional(),
        end: z.string().optional(),
        notes: z.string().optional(),
        categoryId: z.string().optional(),
        repeat: z
          .object({ until: z.string().optional() })
          .nullable()
          .optional(),
      }),
      async ({ id, scope, occurrenceDate, repeat, categoryId, ...fields }) => {
        const where = scopeOf(data().events, id, scope, occurrenceDate);
        const patch: Partial<EventInput> = patchOf({
          ...fields,
          categoryId: categoryId === undefined ? undefined : categoryId || null,
          repeat: repeat && { until: repeat.until ?? null },
        });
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
        const e = eventById(await updateEvent(ai, id, patch, where))!;
        return `已修改行程「${e.title}」${when(e)}（id: ${e.id}）`;
      },
    ),
    tool(
      "delete_event",
      "Delete 1-100 events. occurrenceDate on a repeating event removes only that week.",
      z.object({
        items: z
          .array(
            z.object({ id: z.string(), occurrenceDate: z.string().optional() }),
          )
          .min(1)
          .max(100),
      }),
      async ({ items }) => {
        const titles = items.map((i) => eventById(i.id)?.title ?? "");
        await deleteEvents(
          ai,
          items.map((i) => ({
            id: i.id,
            scope: scopeOf(
              data().events,
              i.id,
              i.occurrenceDate ? "single" : "all",
              i.occurrenceDate,
            ),
          })),
        );
        return `已刪除 ${items.length} 個行程：${titles.map((t) => `「${t}」`).join("、")}`;
      },
    ),
    tool(
      "add_course",
      `Add a course. classTimes: weekly class times (repeat from date), so a 課表 is one call. ${FORMATS}`,
      z.object({ name: z.string(), classTimes: z.array(classTime).optional() }),
      async ({ name, classTimes }) => {
        const id = await addCourse(ai, { name, classTimes }, disk);
        const course = data().courses.find((c) => c.id === id)!;
        const n = classTimes?.length ?? 0;
        return `已新增課程「${course.name}」${n ? `和 ${n} 個上課時間` : ""}（id: ${id}）`;
      },
    ),
    tool(
      "update_course",
      `Rename a course and/or add class times (kept with existing). ${FORMATS}`,
      z.object({
        id: z.string(),
        name: z.string().optional(),
        classTimes: z.array(classTime).optional(),
      }),
      async ({ id, name, classTimes }) => {
        if (name === undefined && !classTimes?.length)
          throw new ActionError(BAD_INPUT);
        if (name !== undefined)
          await updateCourse(ai, id, { name, classTimes }, disk);
        else await addClassTimes(ai, id, classTimes!);
        return `已修改課程「${data().courses.find((c) => c.id === id)!.name}」（id: ${id}）`;
      },
    ),
    tool(
      "delete_course",
      "Delete a course with its assignments and events (its folder stays).",
      z.object({ id: z.string() }),
      async ({ id }) => {
        const name = data().courses.find((c) => c.id === id)?.name ?? "";
        await deleteCourse(ai, id);
        return `已刪除課程「${name}」`;
      },
    ),
    tool(
      "add_assignment",
      "Add an assignment; due is YYYY-MM-DDTHH:MM.",
      z.object({
        courseId: z.string(),
        title: z.string(),
        due: z.string().optional(),
        description: z.string().optional(),
      }),
      async ({ courseId, ...fields }) => {
        const id = await addAssignment(ai, courseId, fields, disk);
        const a = assignment(id)!;
        return `已新增作業「${a.title}」${a.due ? `，截止 ${a.due.replace("T", " ")}` : ""}（id: ${id}）`;
      },
    ),
    tool(
      "update_assignment",
      "Change an assignment, only changed fields. due YYYY-MM-DDTHH:MM or null.",
      z.object({
        id: z.string(),
        title: z.string().optional(),
        due: z.string().nullable().optional(),
        description: z.string().optional(),
        status: z.enum(["未完成", "已繳交"]).optional(),
      }),
      async ({ id, ...fields }) => {
        await updateAssignment(ai, id, patchOf(fields), disk);
        const a = assignment(id)!;
        return `已修改作業「${a.title}」（${a.status}，id: ${id}）`;
      },
    ),
    tool(
      "delete_assignment",
      "Delete an assignment and its planned events (its folder stays).",
      z.object({ id: z.string() }),
      async ({ id }) => {
        const title = assignment(id)?.title ?? "";
        await deleteAssignment(ai, id);
        return `已刪除作業「${title}」`;
      },
    ),
    tool(
      "add_steps",
      "Add 1-30 steps to an assignment; minutes is the estimate.",
      z.object({
        assignmentId: z.string(),
        steps: z
          .array(
            z.object({ title: z.string(), minutes: z.number().optional() }),
          )
          .min(1)
          .max(30),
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
      "Change a step; minutes is the estimate or null.",
      z.object({
        id: z.string(),
        title: z.string().optional(),
        minutes: z.number().nullable().optional(),
        done: z.boolean().optional(),
      }),
      async ({ id, ...fields }) => {
        await updateStep(ai, id, patchOf(fields));
        return `已修改步驟「${stepTitle(id)}」（id: ${id}）`;
      },
    ),
    tool(
      "delete_step",
      "Delete a step and its planned events.",
      z.object({ id: z.string() }),
      async ({ id }) => {
        const title = stepTitle(id);
        await deleteStep(ai, id);
        return `已刪除步驟「${title}」`;
      },
    ),
    tool(
      "schedule_step",
      `Put a step on the calendar for its estimate (1 hour if none). ${FORMATS}`,
      z.object({ id: z.string(), date: z.string(), start: z.string() }),
      async ({ id, ...slot }) => {
        const eventId = await scheduleStep(ai, id, slot);
        const e = eventById(eventId)!;
        return `已安排步驟「${stepTitle(id)}」${when(e)}（行程 id: ${eventId}）`;
      },
    ),
  ];
}
