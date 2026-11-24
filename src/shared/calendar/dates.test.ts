import {
  addDays,
  fileStamp,
  fromMinutes,
  shiftSeriesDate,
  toMinutes,
  weekDates,
  weekStart,
} from "./dates";

test("weekStart follows the setting", () => {
  expect(weekStart("2026-11-21", 1)).toBe("2026-11-16"); // Saturday -> Monday
  expect(weekStart("2026-11-21", 0)).toBe("2026-11-15");
  expect(weekStart("2026-11-16", 1)).toBe("2026-11-16");
  expect(weekStart("2026-11-15", 1)).toBe("2026-11-09"); // Sunday belongs to the week before
});

test("addDays crosses months and years", () => {
  expect(addDays("2026-11-30", 1)).toBe("2026-12-01");
  expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
  expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
});

test("weekDates lists seven days", () => {
  expect(weekDates("2026-12-28")).toEqual([
    "2026-12-28",
    "2026-12-29",
    "2026-12-30",
    "2026-12-31",
    "2027-01-01",
    "2027-01-02",
    "2027-01-03",
  ]);
});

test("minutes convert both ways", () => {
  expect(toMinutes("14:30")).toBe(870);
  expect(toMinutes("00:00")).toBe(0);
  expect(fromMinutes(870)).toBe("14:30");
  expect(fromMinutes(1440)).toBe("24:00");
});

test("fileStamp pads every part", () => {
  expect(fileStamp(new Date(2026, 0, 5, 7, 8, 9))).toBe("20260105-070809");
});

test("moving one occurrence with 全部 moves the series' first date by the same days", () => {
  expect(shiftSeriesDate("2026-09-08", "2026-11-17", "2026-11-18")).toBe(
    "2026-09-09",
  );
  expect(shiftSeriesDate("2026-09-08", "2026-11-17", "2026-11-17")).toBe(
    "2026-09-08",
  );
  expect(shiftSeriesDate("2026-09-08", "2026-11-17", "2026-11-15")).toBe(
    "2026-09-06",
  );
});
