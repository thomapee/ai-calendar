import type { Occurrence } from "../../../shared/calendar";
import { layoutDay, visibleHours } from "./layout";

let n = 0;
function o(start: string, end: string): Occurrence {
  n++;
  return {
    id: `e${n}`,
    title: `行程${n}`,
    categoryId: null,
    notes: "",
    date: "2026-11-18",
    start,
    end,
    repeat: null,
    courseId: null,
    assignmentId: null,
    stepId: null,
    occurrenceDate: "2026-11-18",
  };
}

test("three overlapping 行程 get three columns; a later one reuses column 0", () => {
  const p = layoutDay(
    [
      o("13:00", "15:00"),
      o("13:30", "14:30"),
      o("14:00", "16:00"),
      o("16:00", "17:00"),
    ],
    "08:00",
    "23:00",
    1,
  );
  expect(p.map((x) => [x.col, x.cols])).toEqual([
    [0, 3],
    [1, 3],
    [2, 3],
    [0, 1],
  ]);
  expect(p[0]).toMatchObject({ top: 300, height: 120 });
});

test("input order does not matter and a freed column is reused", () => {
  const p = layoutDay(
    [o("10:00", "11:00"), o("09:00", "12:00"), o("11:00", "12:00")],
    "08:00",
    "23:00",
    1,
  );
  const byStart = Object.fromEntries(
    p.map((x) => [x.occ.start, [x.col, x.cols]]),
  );
  expect(byStart).toEqual({
    "09:00": [0, 2],
    "10:00": [1, 2],
    "11:00": [1, 2],
  });
});

test("行程 outside the visible hours are clipped or left out", () => {
  const p = layoutDay(
    [o("06:00", "09:00"), o("05:00", "07:00")],
    "08:00",
    "23:00",
    2,
  );
  expect(p).toHaveLength(1);
  expect(p[0]).toMatchObject({ top: 0, height: 120 });
});

test("the visible hours widen to show every 行程 of the week, on whole hours", () => {
  expect(visibleHours("08:00", "23:00", [o("10:00", "11:00")])).toEqual({
    start: "08:00",
    end: "23:00",
  });
  expect(
    visibleHours("08:00", "22:00", [o("07:10", "08:30"), o("22:00", "22:40")]),
  ).toEqual({ start: "07:00", end: "23:00" });
  expect(visibleHours("08:00", "23:00", [o("23:00", "23:59")])).toEqual({
    start: "08:00",
    end: "23:59",
  });
});

test("visibleHours widens to show extra times such as a 23:59 截止", () => {
  expect(visibleHours("08:00", "23:00", [], ["23:59"])).toEqual({
    start: "08:00",
    end: "23:59",
  });
  expect(visibleHours("08:00", "20:00", [], ["06:30"])).toEqual({
    start: "06:00",
    end: "20:00",
  });
});
