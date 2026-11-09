import { eq } from "drizzle-orm";
import { z } from "zod";
import { freeIntervals, toBusy } from "@/lib/slots";
import { addDays, localToUtcMs, utcMsToLocal } from "@/lib/time";
import * as s from "../../db/schema";
import { getSettings } from "../../planner/settings";
import { parseIso, toIso } from "../iso";
import { ToolError, type Tool } from "../protocol";
import {
  MAX_RANGE_DAYS,
  MS_PER_DAY,
  RANGE_TOO_LONG,
  isDate,
  loadRange,
  parseDate,
} from "./range";

const MS_PER_MINUTE = 60_000;
const BAD_MINUTES = "minMinutes 需為 5 到 480 的整數";

const input = z.object({
  from: z.string({ error: "from 需為 YYYY-MM-DD 或含時區的時間" }),
  to: z.string({ error: "to 需為 YYYY-MM-DD 或含時區的時間" }),
  minMinutes: z
    .number({ error: BAD_MINUTES })
    .int(BAD_MINUTES)
    .min(5, BAD_MINUTES)
    .max(480, BAD_MINUTES)
    .default(30),
  itemId: z.string({ error: "itemId 需為文字" }).optional(),
});

export const findFreeSlots: Tool<z.infer<typeof input>> = {
  name: "find_free_slots",
  description:
    "Return free intervals of at least minMinutes inside the student's study window between from and to (at most 14 days), after removing classes, commitments, imported events and planned blocks, and never earlier than the current time. When itemId is given, intervals after that item's deadline are flagged afterDeadline: true.",
  input,
  run(db, args, { tz, now }) {
    // A date means the whole local day: start of `from`, end of `to` (inclusive).
    const from = isDate(args.from)
      ? localToUtcMs(parseDate(args.from), "00:00", tz)
      : parseIso(args.from);
    const to = isDate(args.to)
      ? localToUtcMs(addDays(parseDate(args.to), 1), "00:00", tz)
      : parseIso(args.to);
    if (to <= from) throw new ToolError("to 需晚於 from");
    if (to - from > MAX_RANGE_DAYS * MS_PER_DAY)
      throw new ToolError(RANGE_TOO_LONG);

    const item =
      args.itemId === undefined
        ? undefined
        : db.select().from(s.items).where(eq(s.items.id, args.itemId)).get();
    if (args.itemId !== undefined && !item)
      throw new ToolError(`找不到項目「${args.itemId}」`);
    const due = item?.due == null ? null : Date.parse(item.due);

    const start = Math.max(from, now);
    const firstDay = utcMsToLocal(Math.min(start, to - 1), tz);
    const settings = getSettings(db);
    // The window of the first day searched; the slots themselves follow each day's own window.
    const studyWindow =
      settings.studyWindows[
        String(firstDay.weekday) as keyof typeof settings.studyWindows
      ];

    const slots: object[] = [];
    if (start < to) {
      const { events, windows } = loadRange(
        db,
        firstDay.date,
        utcMsToLocal(to - 1, tz).date,
        tz,
      );
      const busy = toBusy(
        events.filter(
          (e) => !(e.kind === "block" && e.blockStatus === "missed"),
        ),
      );
      for (const free of freeIntervals(
        { start, end: to },
        busy,
        windows,
        args.minMinutes,
      )) {
        const parts: [number, number, boolean][] =
          due !== null && free.start < due && free.end > due
            ? [
                [free.start, due, false],
                [due, free.end, true],
              ]
            : [[free.start, free.end, due !== null && free.start >= due]];
        for (const [a, b, after] of parts) {
          if ((b - a) / MS_PER_MINUTE < args.minMinutes) continue;
          slots.push({
            start: toIso(a, tz),
            end: toIso(b, tz),
            minutes: (b - a) / MS_PER_MINUTE,
            ...(item ? { afterDeadline: after } : {}),
          });
        }
      }
    }
    return {
      studyWindow,
      itemDue: due === null ? null : toIso(due, tz),
      slots,
    };
  },
};
