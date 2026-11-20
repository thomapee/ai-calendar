import { and, eq, inArray, isNotNull } from "drizzle-orm";
import { WINDOW_FUTURE_DAYS, WINDOW_PAST_DAYS } from "@/lib/calendar";
import { addDays, localToUtcMs, todayIn, weekdayOf } from "@/lib/time";
import { blockTitle } from "../calendar/week";
import type { Db } from "../db/client";
import * as s from "../db/schema";
import { listCommitments, listCourses } from "../planner/courses";
import { getSettings } from "../planner/settings";
import type { ExportEvent } from "./write";

const SUFFIX = "@student-planner";

/** Every date from `from` to `to` inclusive that falls on `weekday` (1 = Monday). */
function datesOn(weekday: number, from: string, to: string): string[] {
  const dates: string[] = [];
  for (
    let d = addDays(from, (weekday - weekdayOf(from) + 7) % 7);
    d <= to;
    d = addDays(d, 7)
  ) {
    dates.push(d);
  }
  return dates;
}

/** The plan as exportable events: classes, commitments, deadlines and study blocks. */
export function collectExport(db: Db, tz: string, now: number): ExportEvent[] {
  const events: ExportEvent[] = [];
  const today = todayIn(tz, now);

  const from = addDays(today, -WINDOW_PAST_DAYS);
  const to = addDays(today, WINDOW_FUTURE_DAYS);

  // Semester dates are optional: each bound that is set replaces the window's.
  const { semesterStart, semesterEnd } = getSettings(db);
  const classFrom = semesterStart ?? from;
  const classTo = semesterEnd ?? to;
  const skipped = new Set(
    db
      .select()
      .from(s.classSkips)
      .all()
      .map((k) => `${k.sessionId}:${k.date}`),
  );
  for (const course of listCourses(db)) {
    for (const session of course.sessions) {
      for (const date of datesOn(session.weekday, classFrom, classTo)) {
        if (skipped.has(`${session.id}:${date}`)) continue;
        events.push({
          uid: `class-${session.id}-${date}${SUFFIX}`,
          title: course.name,
          start: localToUtcMs(date, session.startTime, tz),
          end: localToUtcMs(date, session.endTime, tz),
          ...(session.location ? { description: session.location } : {}),
        });
      }
    }
  }

  for (const c of listCommitments(db)) {
    for (const date of datesOn(c.weekday, from, to)) {
      events.push({
        uid: `commit-${c.id}-${date}${SUFFIX}`,
        title: c.title,
        start: localToUtcMs(date, c.startTime, tz),
        end: localToUtcMs(date, c.endTime, tz),
      });
    }
  }

  const deadlines = db
    .select()
    .from(s.items)
    .where(and(eq(s.items.status, "open"), isNotNull(s.items.due)))
    .all();
  for (const item of deadlines) {
    const at = Date.parse(item.due ?? "");
    if (Number.isNaN(at)) continue;
    events.push({
      uid: `due-${item.id}${SUFFIX}`,
      title: `截止：${item.title}`,
      start: at,
      end: at,
    });
  }

  const blockRows = db
    .select({
      id: s.blocks.id,
      start: s.blocks.start,
      end: s.blocks.end,
      itemTitle: s.items.title,
      stepTitle: s.steps.title,
      courseName: s.courses.name,
    })
    .from(s.blocks)
    .innerJoin(s.items, eq(s.blocks.itemId, s.items.id))
    .leftJoin(s.steps, eq(s.blocks.stepId, s.steps.id))
    .leftJoin(s.courses, eq(s.items.courseId, s.courses.id))
    .where(inArray(s.blocks.status, ["planned", "done"]))
    .all();
  for (const b of blockRows) {
    events.push({
      uid: `block-${b.id}${SUFFIX}`,
      title: blockTitle(b.stepTitle, b.itemTitle, b.courseName),
      start: Date.parse(b.start),
      end: Date.parse(b.end),
    });
  }

  return events;
}
