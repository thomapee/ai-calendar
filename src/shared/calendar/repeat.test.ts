import type { CalendarEvent } from "../types";
import { occurrencesInWeek, splitOccurrence } from "./repeat";

function ev(over: Partial<CalendarEvent>): CalendarEvent {
  return {
    id: "e",
    title: "行程",
    categoryId: null,
    notes: "",
    date: "2026-11-18",
    start: "10:00",
    end: "12:00",
    repeat: null,
    courseId: null,
    assignmentId: null,
    stepId: null,
    ...over,
  };
}

test("a weekly repeat appears every week from its first date until its end date", () => {
  const cls = ev({
    date: "2026-09-08",
    repeat: { until: "2026-12-31", skip: [] },
  }); // Tuesday
  expect(
    occurrencesInWeek([cls], "2026-11-16").map((o) => o.occurrenceDate),
  ).toEqual(["2026-11-17"]);
  expect(occurrencesInWeek([cls], "2026-09-01")).toEqual([]);
  expect(occurrencesInWeek([cls], "2027-01-04")).toEqual([]);
});

test("an end date on the occurrence day still includes it", () => {
  const cls = ev({
    date: "2026-09-08",
    repeat: { until: "2026-11-17", skip: [] },
  });
  expect(occurrencesInWeek([cls], "2026-11-16")).toHaveLength(1);
});

test("skipped dates are left out; a one-off shows only on its date", () => {
  const cls = ev({
    id: "c",
    date: "2026-09-08",
    repeat: { until: null, skip: ["2026-11-17"] },
  });
  const once = ev({ id: "o", date: "2026-11-20" });
  expect(occurrencesInWeek([cls, once], "2026-11-16").map((o) => o.id)).toEqual(
    ["o"],
  );
  expect(occurrencesInWeek([cls, once], "2026-11-23").map((o) => o.id)).toEqual(
    ["c"],
  );
  expect(occurrencesInWeek([once], "2026-11-16")[0]!.occurrenceDate).toBe(
    "2026-11-20",
  );
});

test("只改這次 then 全部: the single week keeps its own change", () => {
  const cls = ev({
    id: "s",
    title: "統計學",
    date: "2026-09-08",
    start: "10:00",
    end: "12:00",
    repeat: { until: null, skip: [] },
  });
  const { series, single } = splitOccurrence(
    cls,
    "2026-11-17",
    { start: "13:00", end: "15:00" },
    "x",
  );
  const seriesAll = { ...series, title: "統計學（大教室）" };
  const week = occurrencesInWeek([seriesAll, single], "2026-11-16");
  expect(week).toHaveLength(1);
  expect(week[0]).toMatchObject({
    id: "x",
    title: "統計學",
    start: "13:00",
    repeat: null,
    date: "2026-11-17",
  });
  expect(cls.repeat!.skip).toEqual([]); // the input is not mutated
});
