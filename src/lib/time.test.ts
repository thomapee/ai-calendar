import { describe, expect, it } from "vitest";
import {
  addDays,
  formatDue,
  formatTimeRange,
  localToUtcMs,
  mondayOf,
  semesterWeek,
  todayIn,
  utcMsToLocal,
  weekdayOf,
} from "./time";

describe("time helpers", () => {
  it("formats a local time range", () => {
    expect(
      formatTimeRange(
        Date.UTC(2026, 10, 20, 2, 20),
        Date.UTC(2026, 10, 20, 4, 10),
        "Asia/Taipei",
      ),
    ).toBe("10:20–12:10");
  });

  it("converts local wall time to UTC ms", () => {
    expect(localToUtcMs("2026-11-20", "23:59", "Asia/Taipei")).toBe(
      Date.UTC(2026, 10, 20, 15, 59),
    );
  });

  it("converts UTC ms to local parts", () => {
    expect(utcMsToLocal(Date.UTC(2026, 10, 15, 16, 30), "Asia/Taipei")).toEqual(
      { date: "2026-11-16", time: "00:30", weekday: 1 },
    );
  });

  it("finds Monday of the ISO week", () => {
    expect(mondayOf("2026-11-22")).toBe("2026-11-16");
    expect(mondayOf("2026-11-16")).toBe("2026-11-16");
  });

  it("adds days across year boundaries", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2027-03-01", -1)).toBe("2027-02-28");
  });

  it("returns ISO weekdays", () => {
    expect(weekdayOf("2026-11-16")).toBe(1);
    expect(weekdayOf("2026-11-22")).toBe(7);
  });

  it("returns today in the given zone", () => {
    const now = Date.UTC(2026, 10, 15, 16, 30);
    expect(todayIn("Asia/Taipei", now)).toBe("2026-11-16");
    expect(todayIn("UTC", now)).toBe("2026-11-15");
  });

  it("computes the 1-based semester week", () => {
    expect(semesterWeek("2026-11-16", "2026-09-14")).toBe(10);
    expect(semesterWeek("2026-09-14", "2026-09-14")).toBe(1);
    expect(semesterWeek("2026-09-01", "2026-09-14")).toBeNull();
    expect(semesterWeek("2026-11-16", null)).toBeNull();
  });

  it("counts a mid-week start from its Monday and stops after the end week", () => {
    // 2026-09-16 is a Wednesday; the week of Monday 09-14 is week 1.
    expect(semesterWeek("2026-09-14", "2026-09-16")).toBe(1);
    expect(semesterWeek("2026-09-07", "2026-09-16")).toBeNull();
    // End 2027-01-10 is a Sunday in the week of Monday 2027-01-04.
    expect(semesterWeek("2027-01-04", "2026-09-14", "2027-01-10")).toBe(17);
    expect(semesterWeek("2027-01-11", "2026-09-14", "2027-01-10")).toBeNull();
  });

  it("formats a due date", () => {
    expect(formatDue(Date.UTC(2026, 10, 20, 15, 59), "Asia/Taipei")).toBe(
      "11/20（五）23:59",
    );
    expect(formatDue(Date.UTC(2026, 10, 22, 0, 0), "UTC")).toBe(
      "11/22（日）00:00",
    );
  });
});

describe("DST round trip", () => {
  it("round-trips local wall time on both sides of the 2026-11-01 New York change", () => {
    const tz = "America/New_York";
    for (const [date, time] of [
      ["2026-10-31", "12:00"],
      ["2026-11-02", "12:00"],
    ] as const) {
      const local = utcMsToLocal(localToUtcMs(date, time, tz), tz);
      expect(local.date).toBe(date);
      expect(local.time).toBe(time);
    }
    expect(localToUtcMs("2026-10-31", "12:00", tz)).toBe(
      Date.UTC(2026, 9, 31, 16),
    );
    expect(localToUtcMs("2026-11-02", "12:00", tz)).toBe(
      Date.UTC(2026, 10, 2, 17),
    );
  });
});
