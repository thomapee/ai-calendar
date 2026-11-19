// @vitest-environment node
import { readFileSync } from "node:fs";
import { join } from "node:path";
import ICAL from "ical.js";
import { describe, expect, it, vi } from "vitest";
import { IcsError, parseIcs } from "./parse";

const fixture = (name: string): string =>
  readFileSync(join(__dirname, "fixtures", name), "utf8");

const calendar = (...lines: string[]): string =>
  ["BEGIN:VCALENDAR", "VERSION:2.0", ...lines, "END:VCALENDAR"].join("\r\n");

const TZ = "Asia/Taipei";
const range = {
  from: Date.UTC(2026, 10, 15),
  to: Date.UTC(2026, 10, 30),
};

describe("parseIcs", () => {
  it("expands a weekly Taipei rule, skipping the EXDATE", () => {
    const events = parseIcs(fixture("google-weekly.ics"), range, TZ).filter(
      (e) => e.uid === "weekly-algo@google.com",
    );
    // 2026-11-16 and 2026-11-30 10:20 Taipei = 02:20Z; 11-23 excluded.
    expect(events.map((e) => e.start)).toEqual([Date.UTC(2026, 10, 16, 2, 20)]);
    const wider = parseIcs(
      fixture("google-weekly.ics"),
      { from: range.from, to: Date.UTC(2026, 11, 1) },
      TZ,
    ).filter((e) => e.uid === "weekly-algo@google.com");
    expect(wider.map((e) => e.start)).toEqual([
      Date.UTC(2026, 10, 16, 2, 20),
      Date.UTC(2026, 10, 30, 2, 20),
    ]);
    expect(new Set(wider.map((e) => e.key)).size).toBe(2);
    expect(wider[0]).toMatchObject({
      key: "weekly-algo@google.com#2026-11-16T02:20:00.000Z",
      title: "Algorithms",
      end: Date.UTC(2026, 10, 16, 4, 10),
      allDay: false,
    });
  });

  it("skips cancelled events and titles empty summaries", () => {
    const events = parseIcs(fixture("google-weekly.ics"), range, TZ);
    expect(events.some((e) => e.uid === "cancelled-1@google.com")).toBe(false);
    const untitled = events.find((e) => e.uid === "untitled-1@google.com");
    expect(untitled).toMatchObject({
      key: "untitled-1@google.com",
      title: "（無標題）",
      end: untitled?.start,
    });
  });

  it("resolves VTIMEZONE zones and reads floating times in tz", () => {
    const events = parseIcs(fixture("other-zone.ics"), range, TZ);
    const la = events.find((e) => e.uid === "la-meeting@example.com");
    // 09:00 PST (UTC-8) on 2026-11-17.
    expect(la?.start).toBe(Date.UTC(2026, 10, 17, 17));
    expect(la?.end).toBe(Date.UTC(2026, 10, 17, 18));
    const floating = events.find((e) => e.uid === "floating-1@example.com");
    expect(floating?.start).toBe(Date.UTC(2026, 10, 18, 1)); // 09:00 Taipei
  });

  it("handles Canvas-style all-day and timed due events", () => {
    const events = parseIcs(fixture("cool-deadlines.ics"), range, TZ);
    const byUid = Object.fromEntries(events.map((e) => [e.uid, e]));
    expect(byUid["event-assignment-1@canvas"]).toMatchObject({
      allDay: true,
      start: Date.UTC(2026, 10, 19, 16), // 11-20 00:00 Taipei
      end: Date.UTC(2026, 10, 20, 16),
    });
    expect(byUid["event-assignment-2@canvas"]).toMatchObject({
      allDay: false,
      start: Date.UTC(2026, 10, 19, 15, 59),
      end: Date.UTC(2026, 10, 19, 15, 59),
    });
    expect(byUid["event-assignment-3@canvas"]).toMatchObject({
      allDay: true,
      start: Date.UTC(2026, 10, 21, 16),
      end: Date.UTC(2026, 10, 22, 16),
    });
  });

  it("truncates long titles to 120 characters", () => {
    const ics = calendar(
      "BEGIN:VEVENT",
      "UID:long@example.com",
      "DTSTART:20261118T010000Z",
      `SUMMARY:${"長".repeat(130)}`,
      "END:VEVENT",
    );
    expect(parseIcs(ics, range, TZ)[0]?.title).toBe("長".repeat(120));
  });

  it("applies RECURRENCE-ID overrides", () => {
    const events = parseIcs(fixture("override.ics"), range, TZ);
    expect(events.map((e) => [e.title, e.start])).toEqual([
      ["Lab", Date.UTC(2026, 10, 16, 6)],
      ["Lab (moved)", Date.UTC(2026, 10, 24, 1)],
    ]);
    // Keyed by the original occurrence (RECURRENCE-ID), not the moved start.
    expect(events[1]?.key).toBe("lab@example.com#2026-11-23T06:00:00.000Z");
  });

  it("keeps an occurrence's key when an override moves its time", () => {
    const master = [
      "BEGIN:VEVENT",
      "UID:hw@example.com",
      "DTSTART:20261116T155900Z",
      "RRULE:FREQ=WEEKLY;COUNT=2",
      "SUMMARY:Weekly HW",
      "END:VEVENT",
    ];
    const keys = (...extra: string[]) =>
      parseIcs(calendar(...master, ...extra), range, TZ).map((e) => e.key);
    const before = keys();
    const after = keys(
      "BEGIN:VEVENT",
      "UID:hw@example.com",
      "RECURRENCE-ID:20261123T155900Z",
      "DTSTART:20261124T155900Z",
      "SUMMARY:Weekly HW",
      "END:VEVENT",
    );
    expect(before).toEqual([
      "hw@example.com#2026-11-16T15:59:00.000Z",
      "hw@example.com#2026-11-23T15:59:00.000Z",
    ]);
    expect(after).toEqual(before);
  });

  it("keys an override without its master by its RECURRENCE-ID", () => {
    const ics = calendar(
      "BEGIN:VEVENT",
      "UID:orphan@example.com",
      "RECURRENCE-ID;TZID=Asia/Taipei:20261123T140000",
      "DTSTART;TZID=Asia/Taipei:20261124T090000",
      "SUMMARY:Moved",
      "END:VEVENT",
    );
    expect(parseIcs(ics, range, TZ)).toMatchObject([
      {
        key: "orphan@example.com#2026-11-23T06:00:00.000Z",
        start: Date.UTC(2026, 10, 24, 1),
      },
    ]);
  });

  it("caps expansion at 500 occurrences per event", () => {
    const ics = [
      "BEGIN:VCALENDAR",
      "VERSION:2.0",
      "BEGIN:VEVENT",
      "UID:daily@example.com",
      "DTSTART:20260101T010000Z",
      "RRULE:FREQ=DAILY",
      "SUMMARY:Daily",
      "END:VEVENT",
      "END:VCALENDAR",
    ].join("\r\n");
    const events = parseIcs(
      ics,
      { from: Date.UTC(2026, 0, 1), to: Date.UTC(2030, 0, 1) },
      TZ,
    );
    expect(events).toHaveLength(500);
  });

  it("skips a malformed event and keeps the rest", () => {
    const ics = calendar(
      "BEGIN:VEVENT",
      "UID:bad@example.com",
      "DTSTART:20261118T0900",
      "SUMMARY:Bad",
      "END:VEVENT",
      "BEGIN:VEVENT",
      "UID:good@example.com",
      "DTSTART:20261118T010000Z",
      "SUMMARY:Good",
      "END:VEVENT",
    );
    expect(parseIcs(ics, range, TZ).map((e) => e.uid)).toEqual([
      "good@example.com",
    ]);
  });

  it("removes an occurrence whose override is cancelled", () => {
    const ics = calendar(
      "BEGIN:VEVENT",
      "UID:c@example.com",
      "DTSTART:20261116T060000Z",
      "RRULE:FREQ=WEEKLY;COUNT=3",
      "SUMMARY:Class",
      "END:VEVENT",
      "BEGIN:VEVENT",
      "UID:c@example.com",
      "RECURRENCE-ID:20261123T060000Z",
      "DTSTART:20261123T060000Z",
      "STATUS:CANCELLED",
      "SUMMARY:Class",
      "END:VEVENT",
    );
    const events = parseIcs(
      ics,
      { from: range.from, to: Date.UTC(2026, 11, 10) },
      TZ,
    );
    expect(events.map((e) => e.start)).toEqual([
      Date.UTC(2026, 10, 16, 6),
      Date.UTC(2026, 10, 30, 6),
    ]);
  });

  it("bounds total work across many unbounded minutely rules", () => {
    const series = Array.from({ length: 20 }, (_, i) => [
      "BEGIN:VEVENT",
      `UID:m${i}@example.com`,
      "DTSTART:20200101T000000Z",
      "RRULE:FREQ=MINUTELY",
      "SUMMARY:Spam",
      "END:VEVENT",
    ]).flat();
    // Every series expands forever and never reaches the window, so only the
    // shared budget can stop it. A fixed UTC time stands in for the real
    // expansion (about 1 s of CPU alone), keeping the test independent of load.
    const stale = ICAL.Time.fromDateTimeString("2020-01-01T00:00:00Z");
    const next = vi
      .spyOn(ICAL.RecurExpansion.prototype, "next")
      .mockReturnValue(stale);
    try {
      expect(() => parseIcs(calendar(...series), range, TZ)).toThrow(
        new IcsError("外部行事曆太複雜，無法匯入"),
      );
      // Deterministic bound: the shared budget, not 20 × a per-series cap.
      expect(next.mock.calls.length).toBeLessThanOrEqual(200_001);
    } finally {
      next.mockRestore();
    }
  });

  // About 60k real expansions (0.4 s alone). No stub: reaching the window
  // through the real expander is the point, so the timeout leaves headroom
  // for a loaded machine instead.
  it(
    "still reaches the window for an old hourly rule within budget",
    { timeout: 30_000 },
    () => {
      const ics = calendar(
        "BEGIN:VEVENT",
        "UID:h@example.com",
        "DTSTART:20200101T000000Z",
        "RRULE:FREQ=HOURLY",
        "SUMMARY:Hourly",
        "END:VEVENT",
      );
      const day = { from: range.from, to: range.from + 86_400_000 };
      const events = parseIcs(ics, day, TZ);
      expect(events).toHaveLength(24);
      expect(events[0]?.start).toBe(range.from);
    },
  );

  it("caps emitted occurrences across the whole calendar", () => {
    const series = Array.from({ length: 41 }, (_, i) => [
      "BEGIN:VEVENT",
      `UID:d${i}@example.com`,
      "DTSTART:20260101T010000Z",
      "RRULE:FREQ=DAILY",
      "SUMMARY:Daily",
      "END:VEVENT",
    ]).flat();
    expect(() =>
      parseIcs(
        calendar(...series),
        { from: Date.UTC(2026, 0, 1), to: Date.UTC(2030, 0, 1) },
        TZ,
      ),
    ).toThrow(new IcsError("外部行事曆太複雜，無法匯入"));
  });

  it("does not leak a VTIMEZONE into the next parse", () => {
    const event = [
      "BEGIN:VEVENT",
      "UID:z@example.com",
      "DTSTART;TZID=Custom/Odd:20261118T100000",
      "SUMMARY:Odd",
      "END:VEVENT",
    ];
    const withZone = calendar(
      "BEGIN:VTIMEZONE",
      "TZID:Custom/Odd",
      "BEGIN:STANDARD",
      "TZOFFSETFROM:+0530",
      "TZOFFSETTO:+0530",
      "DTSTART:19700101T000000",
      "END:STANDARD",
      "END:VTIMEZONE",
      ...event,
    );
    expect(parseIcs(withZone, range, TZ)[0]?.start).toBe(
      Date.UTC(2026, 10, 18, 4, 30),
    );
    // Unknown zone and no VTIMEZONE: falls back to tz (Taipei, +08:00).
    expect(parseIcs(calendar(...event), range, TZ)[0]?.start).toBe(
      Date.UTC(2026, 10, 18, 2),
    );
  });

  it("rethrows non-calendar errors such as an invalid tz", () => {
    expect(() =>
      parseIcs(fixture("cool-deadlines.ics"), range, "Not/AZone"),
    ).toThrow(RangeError);
  });

  it("rejects text that is not a calendar", () => {
    expect(() => parseIcs("hello world", range, TZ)).toThrow(IcsError);
    expect(() => parseIcs("hello world", range, TZ)).toThrow(
      "不是有效的外部行事曆檔案",
    );
    expect(() =>
      parseIcs("BEGIN:VCALENDAR\nEND:VCALENDAR", range, TZ),
    ).not.toThrow();
  });
});
