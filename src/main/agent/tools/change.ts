import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
import { z } from "zod";
import {
  ActionError,
  addAssignment,
  addClassTimes,
  addCourse,
  addEvents,
  BAD_INPUT,
  deleteAssignment,
  deleteCourse,
  deleteEvents,
  scheduleAssignment,
  updateAssignment,
  updateCourse,
  updateEvent,
} from "../../actions";
import {
  dayOfWeek,
  occursOn,
  shiftSeriesDate,
  WEEKDAYS,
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
  title: z.string().optional(),
  date: z.string(),
  start: z.string(),
  end: z.string().optional(),
  assignmentId: z.string().optional(),
  notes: z.string().optional(),
  repeat: z.object({ until: z.string().optional() }).optional(),
});

/** An event the model described, as the action takes it. */
function eventInput(e: z.infer<typeof newEvent>): EventInput {
  return {
    title: e.title!,
    date: e.date,
    start: e.start,
    end: e.end!,
    notes: e.notes ?? "",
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
  if (!occursOn(event, occurrenceDate))
    throw new ActionError("這天沒有這個行程");
  return { mode: "single", occurrenceDate };
}

export function changeTools(deps: AppToolDeps): ToolDefinition[] {
  const { disk } = deps;
  const ai = aiChanges(deps.store);
  const data = () => deps.store.data;
  const eventById = (id: string) => data().events.find((e) => e.id === id);
  const assignment = (id: string) =>
    data().assignments.find((a) => a.id === id);
  const course = (id: string) => data().courses.find((c) => c.id === id);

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
      `Add 1-100 events. ${FORMATS} repeat {until?}: weekly from date, no until = forever. assignmentId: a study session for that assignment (title from it, 1 hour if no end).`,
      z.object({ events: z.array(newEvent).min(1).max(100) }),
      async ({ events }) => {
        const plain = events.filter((e) => !e.assignmentId);
        if (plain.some((e) => !e.title || !e.end))
          throw new ActionError("行程要有標題和結束時間");
        const ids = plain.length
          ? await addEvents(ai, plain.map(eventInput))
          : [];
        for (const e of events.filter((e) => e.assignmentId))
          ids.push(
            await scheduleAssignment(ai, e.assignmentId!, {
              date: e.date,
              start: e.start,
              ...(e.end && { end: e.end }),
            }),
          );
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
      `Change one event, only changed fields. ${FORMATS} Repeating: "single" + occurrenceDate changes that week only; "all" changes the series (to move it to another day give occurrenceDate, the week moved from, and date, where it goes). repeat: null stops a weekly repeat.`,
      z.object({
        id: z.string(),
        scope: z.enum(["single", "all"]),
        occurrenceDate: z.string().optional(),
        title: z.string().optional(),
        date: z.string().optional(),
        start: z.string().optional(),
        end: z.string().optional(),
        notes: z.string().optional(),
        repeat: z
          .object({ until: z.string().optional() })
          .nullable()
          .optional(),
      }),
      async ({ id, scope, occurrenceDate, repeat, ...fields }) => {
        const where = scopeOf(data().events, id, scope, occurrenceDate);
        const patch: Partial<EventInput> = patchOf({
          ...fields,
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
          if (!occursOn(current, occurrenceDate))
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
      "save_course",
      `No id: add a course. id: rename it and/or add class times (kept with existing). classTimes: weekly (repeat from date to the end of its semester), so a 課表 is one call. ${FORMATS}`,
      z.object({
        id: z.string().optional(),
        name: z.string().optional(),
        classTimes: z.array(classTime).optional(),
      }),
      async ({ id, name, classTimes }) => {
        if (!id) {
          if (name === undefined) throw new ActionError(BAD_INPUT);
          const added = await addCourse(ai, { name, classTimes }, disk);
          const n = classTimes?.length ?? 0;
          return `已新增課程「${course(added)!.name}」${n ? `和 ${n} 個上課時間` : ""}（id: ${added}）`;
        }
        if (name === undefined && !classTimes?.length)
          throw new ActionError(BAD_INPUT);
        if (name !== undefined)
          await updateCourse(ai, id, { name, classTimes }, disk);
        else await addClassTimes(ai, id, classTimes!);
        return `已修改課程「${course(id)!.name}」（id: ${id}）`;
      },
    ),
    tool(
      "save_assignment",
      "No id: add an assignment (courseId, title). id: change only the fields given. due YYYY-MM-DDTHH:MM, null for none.",
      z.object({
        id: z.string().optional(),
        courseId: z.string().optional(),
        title: z.string().optional(),
        due: z.string().nullable().optional(),
        description: z.string().optional(),
        status: z.enum(["未完成", "已繳交"]).optional(),
      }),
      async ({ id, courseId, ...fields }) => {
        if (!id) {
          if (!courseId || fields.title === undefined)
            throw new ActionError(BAD_INPUT);
          const added = await addAssignment(
            ai,
            courseId,
            {
              title: fields.title,
              due: fields.due,
              description: fields.description,
            },
            disk,
          );
          const a = assignment(added)!;
          return `已新增作業「${a.title}」${a.due ? `，截止 ${a.due.replace("T", " ")}` : ""}（id: ${added}）`;
        }
        await updateAssignment(ai, id, patchOf(fields), disk);
        const a = assignment(id)!;
        return `已修改作業「${a.title}」（${a.status}，id: ${id}）`;
      },
    ),
    tool(
      "delete",
      "Delete 1-100 events, courses (with their assignments and events) or assignments (with their study sessions); folders stay. occurrenceDate on a repeating event removes only that week.",
      z.object({
        kind: z.enum(["event", "course", "assignment"]),
        items: z
          .array(
            z.object({ id: z.string(), occurrenceDate: z.string().optional() }),
          )
          .min(1)
          .max(100),
      }),
      async ({ kind, items }) => {
        if (kind === "event") {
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
        }
        const names: string[] = [];
        for (const { id } of items) {
          if (kind === "course") {
            names.push(course(id)?.name ?? "");
            await deleteCourse(ai, id);
          } else {
            names.push(assignment(id)?.title ?? "");
            await deleteAssignment(ai, id);
          }
        }
        return `已刪除${kind === "course" ? "課程" : "作業"}：${names.map((t) => `「${t}」`).join("、")}`;
      },
    ),
  ];
}
