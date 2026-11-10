import { and, eq, gt, lt, ne } from "drizzle-orm";
import type { Interval } from "@/lib/slots";
import { addDays, localToUtcMs, semesterWeek, weekdayOf } from "@/lib/time";
import type { WeekData, WeekEvent } from "@/lib/week-types";
import type { Db } from "../db/client";
import * as s from "../db/schema";

/** Block title: the step's title if any, else the item's, prefixed with the course name. */
export function blockTitle(
  stepTitle: string | null,
  itemTitle: string,
  courseName: string | null,
): string {
  const title = stepTitle ?? itemTitle;
  return courseName ? `${courseName}：${title}` : title;
}

/**
 * Concrete events of the week starting on `weekStart` (a Monday) in `tz`:
 * recurring classes and commitments, stored study blocks and imported events,
 * sorted by start then end.
 */
export function getWeek(db: Db, weekStart: string, tz: string): WeekData {
  const days = Array.from({ length: 7 }, (_, i) => addDays(weekStart, i));
  const weekStartMs = localToUtcMs(weekStart, "00:00", tz);
  const weekEndMs = localToUtcMs(addDays(weekStart, 7), "00:00", tz);

  const cfg = db.select().from(s.settings).where(eq(s.settings.id, 1)).get();
  const semesterStart = cfg?.semesterStart ?? null;
  const semesterEnd = cfg?.semesterEnd ?? null;
  const semesterSet = semesterStart !== null && semesterEnd !== null;
  const studyWindows = JSON.parse(
    cfg?.studyWindows ?? "{}",
  ) as Partial<s.StudyWindows>;

  const events: WeekEvent[] = [];

  if (semesterSet) {
    const skipped = new Set(
      db
        .select()
        .from(s.classSkips)
        .all()
        .map((k) => `${k.sessionId}:${k.date}`),
    );
    const sessions = db
      .select({
        id: s.classSessions.id,
        weekday: s.classSessions.weekday,
        startTime: s.classSessions.startTime,
        endTime: s.classSessions.endTime,
        location: s.classSessions.location,
        name: s.courses.name,
        color: s.courses.color,
      })
      .from(s.classSessions)
      .innerJoin(s.courses, eq(s.classSessions.courseId, s.courses.id))
      .all();
    for (const session of sessions) {
      const date = days[session.weekday - 1];
      if (!date || date < semesterStart || date > semesterEnd) continue;
      const id = `${session.id}:${date}`;
      if (skipped.has(id)) continue;
      events.push({
        id,
        kind: "class",
        title: session.name,
        start: localToUtcMs(date, session.startTime, tz),
        end: localToUtcMs(date, session.endTime, tz),
        color: session.color,
        sessionId: session.id,
        location: session.location,
      });
    }
  }

  for (const c of db.select().from(s.commitments).all()) {
    const date = days[c.weekday - 1];
    if (!date) continue;
    events.push({
      id: `${c.id}:${date}`,
      kind: "commitment",
      title: c.title,
      start: localToUtcMs(date, c.startTime, tz),
      end: localToUtcMs(date, c.endTime, tz),
      color: null,
    });
  }

  const blockRows = db
    .select({
      id: s.blocks.id,
      itemId: s.blocks.itemId,
      stepId: s.blocks.stepId,
      start: s.blocks.start,
      end: s.blocks.end,
      status: s.blocks.status,
      itemTitle: s.items.title,
      stepTitle: s.steps.title,
      courseName: s.courses.name,
      color: s.courses.color,
    })
    .from(s.blocks)
    .innerJoin(s.items, eq(s.blocks.itemId, s.items.id))
    .leftJoin(s.steps, eq(s.blocks.stepId, s.steps.id))
    .leftJoin(s.courses, eq(s.items.courseId, s.courses.id))
    .where(
      and(
        ne(s.blocks.status, "cancelled"),
        lt(s.blocks.start, new Date(weekEndMs).toISOString()),
        gt(s.blocks.end, new Date(weekStartMs).toISOString()),
      ),
    )
    .all();
  for (const b of blockRows) {
    events.push({
      id: b.id,
      kind: "block",
      title: blockTitle(b.stepTitle, b.itemTitle, b.courseName),
      start: Date.parse(b.start),
      end: Date.parse(b.end),
      color: b.color,
      itemId: b.itemId,
      ...(b.stepId ? { stepId: b.stepId } : {}),
      // The query excludes cancelled; this only narrows the type.
      blockStatus: b.status === "cancelled" ? "planned" : b.status,
    });
  }

  const importedRows = db
    .select({
      id: s.importedEvents.id,
      title: s.importedEvents.title,
      start: s.importedEvents.start,
      end: s.importedEvents.end,
      allDay: s.importedEvents.allDay,
    })
    .from(s.importedEvents)
    .innerJoin(
      s.calendarSources,
      eq(s.importedEvents.sourceId, s.calendarSources.id),
    )
    .where(
      and(
        eq(s.calendarSources.role, "busy"),
        lt(s.importedEvents.start, new Date(weekEndMs).toISOString()),
        gt(s.importedEvents.end, new Date(weekStartMs).toISOString()),
      ),
    )
    .all();
  for (const row of importedRows) {
    const start = Date.parse(row.start);
    const end = Date.parse(row.end);
    events.push({
      id: row.id,
      kind: "imported",
      title: row.title,
      start,
      end,
      color: null,
      allDay: row.allDay,
    });
  }
  events.sort(
    (a, b) => a.start - b.start || a.end - b.end || a.id.localeCompare(b.id),
  );

  const windows: Interval[] = [];
  for (const date of days) {
    const w = studyWindows[String(weekdayOf(date)) as keyof s.StudyWindows];
    if (!w) continue;
    windows.push({
      start: localToUtcMs(date, w.start, tz),
      end: localToUtcMs(date, w.end, tz),
    });
  }

  return {
    weekStart,
    days,
    events,
    windows,
    semesterSet,
    semesterWeek: semesterSet
      ? semesterWeek(weekStart, semesterStart, semesterEnd)
      : null,
  };
}
