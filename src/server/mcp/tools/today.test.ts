// @vitest-environment node
import { openDb } from "../../db/client";
import { updateSettings } from "../../planner/settings";
import { getToday } from "./today";

const TZ = "Asia/Taipei";
// Wednesday 2026-11-11 09:30 in Taipei.
const NOW = Date.parse("2026-11-11T09:30:00+08:00");
const windows = (wed: { start: string; end: string } | null) => ({
  "1": null,
  "2": null,
  "3": wed,
  "4": null,
  "5": null,
  "6": null,
  "7": null,
});

describe("get_today", () => {
  it("returns the date, week and today's study window", () => {
    const db = openDb(":memory:");
    updateSettings(db, {
      semesterStart: "2026-09-14",
      semesterEnd: "2027-01-17",
      studyWindows: windows({ start: "19:00", end: "22:30" }),
    });
    expect(getToday.run(db, {}, { tz: TZ, now: NOW })).toEqual({
      date: "2026-11-11",
      weekday: "Wed",
      now: "2026-11-11T09:30:00.000+08:00",
      timeZone: TZ,
      semesterWeek: 9,
      semester: { start: "2026-09-14", end: "2027-01-17" },
      studyWindow: { start: "19:00", end: "22:30" },
    });
  });

  it("returns the default window and no semester for a fresh database", () => {
    const db = openDb(":memory:");
    expect(getToday.run(db, {}, { tz: TZ, now: NOW })).toMatchObject({
      semesterWeek: null,
      semester: { start: null, end: null },
      studyWindow: { start: "08:00", end: "23:00" },
    });
  });
});
