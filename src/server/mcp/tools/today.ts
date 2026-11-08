import { z } from "zod";
import { TZDate } from "@date-fns/tz";
import { semesterWeek, utcMsToLocal } from "@/lib/time";
import { getSettings } from "../../planner/settings";
import type { Tool } from "../protocol";

const WEEKDAYS = ["", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

const input = z.object({});

export const getToday: Tool<z.infer<typeof input>> = {
  name: "get_today",
  description:
    "Return today's date, the time zone, the current local time and the semester week. Call this first to learn what 'today', 'tomorrow' and 'this week' mean for the student.",
  input,
  run(db, _input, { tz, now }) {
    const settings = getSettings(db);
    const local = utcMsToLocal(now, tz);
    return {
      date: local.date,
      weekday: WEEKDAYS[local.weekday],
      now: new TZDate(now, tz).toISOString(),
      timeZone: tz,
      semesterWeek: semesterWeek(
        local.date,
        settings.semesterStart,
        settings.semesterEnd,
      ),
      semester: { start: settings.semesterStart, end: settings.semesterEnd },
      studyWindow:
        settings.studyWindows[
          String(local.weekday) as keyof typeof settings.studyWindows
        ],
    };
  },
};
