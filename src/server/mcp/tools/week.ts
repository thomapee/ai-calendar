import { z } from "zod";
import { addDays, localToUtcMs, utcMsToLocal, weekdayOf } from "@/lib/time";
import { listCommitments, listCourses } from "../../planner/courses";
import { getSettings } from "../../planner/settings";
import { toIso } from "../iso";
import { ToolError, type Tool } from "../protocol";
import { blockView, titleLookup } from "./item-view";
import {
  MAX_RANGE_DAYS,
  RANGE_TOO_LONG,
  WEEKDAYS,
  daysBetween,
  loadRange,
  parseDate,
} from "./range";

const input = z.object({
  from: z.string({ error: "from 需為 YYYY-MM-DD" }),
  to: z.string({ error: "to 需為 YYYY-MM-DD" }).optional(),
});

export const getWeek: Tool<z.infer<typeof input>> = {
  name: "get_week",
  description:
    "Return everything that occupies the student's calendar for a date range of at most 14 days: class sessions (cancelled sessions are listed with skipped: true and do not occupy time), weekly commitments, imported busy events, and planned, done and missed work blocks. Use it to see what is already scheduled before proposing any change.",
  input,
  run(db, { from: fromText, to: toText }, { tz }) {
    const from = parseDate(fromText);
    const to = toText === undefined ? addDays(from, 6) : parseDate(toText);
    if (to < from) throw new ToolError("to 不可早於 from");
    const count = daysBetween(from, to) + 1;
    if (count > MAX_RANGE_DAYS) throw new ToolError(RANGE_TOO_LONG);

    const { events } = loadRange(db, from, to, tz);
    const settings = getSettings(db);
    const courses = listCourses(db);
    const commitments = listCommitments(db);
    const title = titleLookup(db);
    const { semesterStart, semesterEnd } = settings;

    const days = Array.from({ length: count }, (_, i) => {
      const date = addDays(from, i);
      const weekday = weekdayOf(date);
      // Like the calendar view, classes only exist inside the semester.
      const inSemester =
        semesterStart !== null &&
        semesterEnd !== null &&
        date >= semesterStart &&
        date <= semesterEnd;
      const onDate = (ms: number) => utcMsToLocal(ms, tz).date === date;
      const dayStart = localToUtcMs(date, "00:00", tz);
      const dayEnd = localToUtcMs(addDays(date, 1), "00:00", tz);
      return {
        date,
        weekday: WEEKDAYS[weekday],
        classes: courses
          .flatMap((c) =>
            c.sessions
              .filter((x) => inSemester && x.weekday === weekday)
              .map((x) => ({ course: c, session: x })),
          )
          .sort((a, b) =>
            a.session.startTime.localeCompare(b.session.startTime),
          )
          .map(({ course, session }) => ({
            sessionId: session.id,
            course: course.name,
            courseId: course.id,
            start: toIso(localToUtcMs(date, session.startTime, tz), tz),
            end: toIso(localToUtcMs(date, session.endTime, tz), tz),
            location: session.location,
            skipped: session.skips.includes(date),
          })),
        commitments: commitments
          .filter((m) => m.weekday === weekday)
          .map((m) => ({
            id: m.id,
            title: m.title,
            kind: m.kind,
            start: toIso(localToUtcMs(date, m.startTime, tz), tz),
            end: toIso(localToUtcMs(date, m.endTime, tz), tz),
          })),
        importedEvents: events
          // On every day it occupies: an imported event may span several.
          .filter(
            (e) =>
              e.kind === "imported" && e.start < dayEnd && e.end > dayStart,
          )
          .map((e) => ({
            id: e.id,
            title: e.title,
            start: toIso(e.start, tz),
            end: toIso(e.end, tz),
            allDay: e.allDay ?? false,
          })),
        blocks: events
          .filter((e) => e.kind === "block" && onDate(e.start))
          .map((e) =>
            blockView(
              {
                id: e.id,
                itemId: e.itemId ?? "",
                stepId: e.stepId ?? null,
                start: e.start,
                end: e.end,
                status: e.blockStatus ?? "planned",
              },
              title(e.itemId ?? "", e.stepId ?? null),
              tz,
            ),
          ),
      };
    });
    return { from, to, days };
  },
};
