import { describe, expect, it } from "vitest";
import { classStartOn, resolveDue, type DateContext } from "./capture-dates";

const tz = "Asia/Taipei";
const ctx: DateContext = {
  today: "2026-11-05",
  semesterStart: "2026-09-07",
  tz,
};

describe("resolveDue", () => {
  it("resolves an absolute date to 23:59 local", () => {
    expect(resolveDue({ date: "2026-10-25" }, ctx)).toEqual({
      due: "2026-10-25T15:59:00.000Z",
      relative: false,
    });
  });

  it("resolves a day offset with a time and marks it relative", () => {
    expect(resolveDue({ dayOffset: 1, time: "15:00" }, ctx)).toEqual({
      due: "2026-11-06T07:00:00.000Z",
      relative: true,
    });
  });

  it("resolves a week offset plus weekday", () => {
    expect(resolveDue({ weekOffset: 1, weekday: 4 }, ctx)).toEqual({
      due: "2026-11-12T15:59:00.000Z",
      relative: true,
    });
  });

  it("resolves a semester week plus weekday, and needs a semester start", () => {
    expect(resolveDue({ week: 9, weekday: 7 }, ctx)).toEqual({
      due: "2026-11-08T15:59:00.000Z",
      relative: false,
    });
    expect(
      resolveDue({ week: 9, weekday: 7 }, { ...ctx, semesterStart: null }).due,
    ).toBeNull();
  });

  it("gives null for invalid or empty phrases", () => {
    expect(resolveDue({ date: "2026-02-30" }, ctx).due).toBeNull();
    expect(resolveDue({ weekday: 8, weekOffset: 0 }, ctx).due).toBeNull();
    expect(resolveDue({ dayOffset: 1, time: "25:00" }, ctx).due).toBeNull();
    expect(resolveDue({ dayOffset: 1, time: "12:60" }, ctx).due).toBeNull();
    expect(resolveDue({}, ctx)).toEqual({ due: null, relative: false });
    expect(resolveDue(null, ctx)).toEqual({ due: null, relative: false });
  });

  it("applies the precedence date, week, weekOffset, dayOffset", () => {
    expect(
      resolveDue({ date: "2026-10-25", week: 9, weekday: 7, dayOffset: 1 }, ctx)
        .due,
    ).toBe("2026-10-25T15:59:00.000Z");
    expect(
      resolveDue({ week: 9, weekday: 7, weekOffset: 1, dayOffset: 1 }, ctx).due,
    ).toBe("2026-11-08T15:59:00.000Z");
    expect(
      resolveDue({ weekOffset: 1, weekday: 4, dayOffset: 1 }, ctx).due,
    ).toBe("2026-11-12T15:59:00.000Z");
  });

  it("does not fall through when the winning form is invalid", () => {
    expect(
      resolveDue({ date: "2026-02-30", dayOffset: 1 }, ctx).due,
    ).toBeNull();
  });
});

describe("classStartOn", () => {
  it("returns the first session on that date's weekday", () => {
    expect(
      classStartOn("2026-10-26", [{ weekday: 1, startTime: "13:10" }], tz),
    ).toBe("2026-10-26T05:10:00.000Z");
  });

  it("returns null when no session falls on that weekday", () => {
    expect(
      classStartOn("2026-10-27", [{ weekday: 1, startTime: "13:10" }], tz),
    ).toBeNull();
  });

  it("picks the earliest start when several sessions share the weekday", () => {
    expect(
      classStartOn(
        "2026-10-26",
        [
          { id: "b", weekday: 1, startTime: "13:10" },
          { id: "a", weekday: 1, startTime: "08:10" },
        ],
        tz,
      ),
    ).toBe("2026-10-26T00:10:00.000Z");
  });
});
