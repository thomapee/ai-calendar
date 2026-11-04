// @vitest-environment node
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { IcsError, parseIcs } from "./parse";

const fixture = (name: string): string =>
  readFileSync(join(__dirname, "fixtures", name), "utf8");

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

  it("applies RECURRENCE-ID overrides", () => {
    const events = parseIcs(fixture("override.ics"), range, TZ);
    expect(events.map((e) => [e.title, e.start])).toEqual([
      ["Lab", Date.UTC(2026, 10, 16, 6)],
      ["Lab (moved)", Date.UTC(2026, 10, 24, 1)],
    ]);
    expect(events[1]?.key).toBe("lab@example.com#2026-11-24T01:00:00.000Z");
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

  it("rejects text that is not a calendar", () => {
    expect(() => parseIcs("hello world", range, TZ)).toThrow(IcsError);
    expect(() => parseIcs("hello world", range, TZ)).toThrow(
      "不是有效的行事曆檔案",
    );
    expect(() =>
      parseIcs("BEGIN:VCALENDAR\nEND:VCALENDAR", range, TZ),
    ).not.toThrow();
  });
});
