import { addDays, daysBetween, splitOccurrence } from "../../shared/calendar";
import {
  eventInputSchema,
  eventPatchSchema,
  idSchema,
  scopeSchema,
} from "../../shared/schema";
import type {
  CalendarEvent,
  Data,
  EventInput,
  Scope,
} from "../../shared/types";
import type { Changes } from "../store";
import { ActionError, parse } from "./errors";

function check(data: Readonly<Data>, e: CalendarEvent): void {
  if (!e.title) throw new ActionError("請輸入標題");
  if (e.end <= e.start) throw new ActionError("結束時間要晚於開始時間");
  if (e.repeat?.until != null && e.repeat.until < e.date)
    throw new ActionError("重複結束日期不能早於開始日期");
  if (
    e.categoryId !== null &&
    !data.categories.some((c) => c.id === e.categoryId)
  )
    throw new ActionError("找不到這個類別");
}

function find(data: Readonly<Data>, id: string): CalendarEvent {
  const e = data.events.find((x) => x.id === id);
  if (!e) throw new ActionError("找不到這個行程");
  return e;
}

/**
 * Applies an input patch to an event. A repeat keeps its skipped dates, and when the series
 * moves to another first date they move by the same number of days.
 */
function apply(e: CalendarEvent, patch: Partial<EventInput>): CalendarEvent {
  const { repeat, title, ...rest } = patch;
  const next: CalendarEvent = { ...e, ...rest };
  if (title !== undefined) next.title = title.trim();
  if (repeat !== undefined)
    next.repeat =
      repeat === null
        ? null
        : { until: repeat.until, skip: e.repeat?.skip ?? [] };
  if (next.repeat && rest.date !== undefined && rest.date !== e.date) {
    const shift = daysBetween(e.date, rest.date);
    next.repeat = {
      ...next.repeat,
      skip: next.repeat.skip.map((d) => addDays(d, shift)),
    };
  }
  return next;
}

export async function addEvent(
  store: Changes,
  input: EventInput,
): Promise<string> {
  const value = parse(eventInputSchema, input);
  const event = apply(
    {
      id: crypto.randomUUID(),
      title: "",
      categoryId: null,
      notes: "",
      date: value.date,
      start: value.start,
      end: value.end,
      repeat: null,
      courseId: null,
      assignmentId: null,
      stepId: null,
    },
    value,
  );
  return store.change(`新增行程：${event.title}`, (d) => {
    check(d, event);
    d.events.push(event);
    return event.id;
  });
}

/**
 * Edits an event. Returns the id of the event the edit left: a new one when a single
 * occurrence of a repeat was split off, else `id`.
 */
export async function updateEvent(
  store: Changes,
  id: string,
  patch: Partial<EventInput>,
  scope: Scope,
): Promise<string> {
  parse(idSchema, id);
  const value = parse(eventPatchSchema, patch);
  const where = parse(scopeSchema, scope);
  const done = await store.change(
    (r: { title: string }) => `修改行程：${r.title}`,
    (d) => {
      const current = find(d, id);
      if (where.mode === "single" && current.repeat) {
        // splitOccurrence gives the copy its own id and no repeat.
        const fields = apply(current, value);
        const { series, single } = splitOccurrence(
          current,
          where.occurrenceDate,
          { ...fields, date: value.date ?? where.occurrenceDate },
          crypto.randomUUID(),
        );
        check(d, single);
        d.events = d.events.map((e) => (e.id === id ? series : e));
        d.events.push(single);
        return { id: single.id, title: single.title };
      }
      const next = apply(current, value);
      check(d, next);
      d.events = d.events.map((e) => (e.id === id ? next : e));
      return { id, title: next.title };
    },
  );
  return done.id;
}

export async function deleteEvent(
  store: Changes,
  id: string,
  scope: Scope,
): Promise<void> {
  parse(idSchema, id);
  const where = parse(scopeSchema, scope);
  await store.change(
    (title: string) => `刪除行程：${title}`,
    (d) => {
      const current = find(d, id);
      if (where.mode === "single" && current.repeat) {
        const skip = [...current.repeat.skip, where.occurrenceDate];
        d.events = d.events.map((e) =>
          e.id === id ? { ...e, repeat: { ...current.repeat!, skip } } : e,
        );
      } else {
        d.events = d.events.filter((e) => e.id !== id);
      }
      return current.title;
    },
  );
}
