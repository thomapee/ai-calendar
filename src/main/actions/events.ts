import {
  addDays,
  daysBetween,
  occursOn,
  splitOccurrence,
} from "../../shared/calendar";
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

/** The most 行程 one batch takes. */
const MAX_BATCH = 100;

function badBatch(): ActionError {
  return new ActionError(`一次要新增或刪除 1 到 ${MAX_BATCH} 個行程`);
}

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

/** A 行程 for one of its occurrences: `date` must be one, not a day the series skips. */
function mustOccur(e: CalendarEvent, date: string): void {
  if (!occursOn(e, date)) throw new ActionError("這天沒有這個行程");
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

function newEvent(input: EventInput): CalendarEvent {
  const value = parse(eventInputSchema, input);
  return apply(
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
    },
    value,
  );
}

export async function addEvent(
  store: Changes,
  input: EventInput,
): Promise<string> {
  const event = newEvent(input);
  return store.change(`新增行程：${event.title}`, (d) => {
    check(d, event);
    d.events.push(event);
    return event.id;
  });
}

/** Adds 1 to 100 行程 as one undo entry; returns their ids in order. Any refusal adds none. */
export async function addEvents(
  store: Changes,
  inputs: readonly EventInput[],
): Promise<string[]> {
  if (inputs.length === 0 || inputs.length > MAX_BATCH) throw badBatch();
  const events = inputs.map(newEvent);
  return store.change(
    events.length === 1
      ? `新增行程：${events[0]!.title}`
      : `新增 ${events.length} 個行程`,
    (d) => {
      for (const e of events) {
        check(d, e);
        d.events.push(e);
      }
      return events.map((e) => e.id);
    },
  );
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
        mustOccur(current, where.occurrenceDate);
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

/** Removes one occurrence of (or all of) a 行程 from `d`; returns its title. */
function removeFrom(d: Data, id: string, where: Scope): string {
  const current = find(d, id);
  if (where.mode === "single" && current.repeat) {
    mustOccur(current, where.occurrenceDate);
    const skip = [...current.repeat.skip, where.occurrenceDate];
    d.events = d.events.map((e) =>
      e.id === id ? { ...e, repeat: { ...current.repeat!, skip } } : e,
    );
  } else {
    d.events = d.events.filter((e) => e.id !== id);
  }
  return current.title;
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
    (d) => removeFrom(d, id, where),
  );
}

/** Deletes 1 to 100 行程 (or single occurrences) as one undo entry; any refusal deletes none. */
export async function deleteEvents(
  store: Changes,
  items: readonly { id: string; scope: Scope }[],
): Promise<void> {
  if (items.length === 0 || items.length > MAX_BATCH) throw badBatch();
  const parsed = items.map((i) => ({
    id: parse(idSchema, i.id),
    where: parse(scopeSchema, i.scope),
  }));
  await store.change(
    (titles: string[]) =>
      titles.length === 1
        ? `刪除行程：${titles[0]}`
        : `刪除 ${titles.length} 個行程`,
    (d) => parsed.map(({ id, where }) => removeFrom(d, id, where)),
  );
}
