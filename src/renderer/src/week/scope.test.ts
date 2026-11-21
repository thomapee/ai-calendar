import { shiftSeriesDate } from "./scope";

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
