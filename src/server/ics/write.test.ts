import { describe, expect, it } from "vitest";
import { buildIcs } from "./write";

const NOW = Date.UTC(2026, 10, 5, 1, 2, 3);
const octets = (s: string) => new TextEncoder().encode(s).length;
const unfold = (s: string) => s.replace(/\r\n /g, "");

describe("buildIcs", () => {
  it("writes a CRLF calendar with UTC stamps", () => {
    const ics = buildIcs(
      [{ uid: "a@x", title: "統計學", start: NOW, end: NOW + 3_600_000 }],
      NOW,
    );
    expect(ics.endsWith("\r\n")).toBe(true);
    expect(ics.replace(/\r\n/g, "")).not.toMatch(/[\r\n]/);
    expect(ics).toContain("PRODID:-//student-planner//zh-TW\r\n");
    expect(ics).toContain("X-WR-CALNAME:AI日曆");
    expect(ics).toContain("UID:a@x\r\n");
    expect(ics).toContain("DTSTAMP:20261105T010203Z\r\n");
    expect(ics).toContain("DTSTART:20261105T010203Z\r\n");
    expect(ics).toContain("DTEND:20261105T020203Z\r\n");
  });

  it("writes a zero-length event, such as a deadline, with DTSTART only", () => {
    const ics = buildIcs(
      [{ uid: "due@x", title: "截止：作業一", start: NOW, end: NOW }],
      NOW,
    );
    expect(ics).toContain("DTSTART:20261105T010203Z\r\n");
    expect(ics).not.toContain("DTEND");
  });

  it("escapes TEXT values", () => {
    const ics = buildIcs(
      [
        {
          uid: "a@x",
          title: "a;b,c\\d\ne",
          description: "x,y",
          start: NOW,
          end: NOW,
        },
      ],
      NOW,
    );
    expect(ics).toContain("SUMMARY:a\\;b\\,c\\\\d\\ne\r\n");
    expect(ics).toContain("DESCRIPTION:x\\,y\r\n");
  });

  it("folds a long Chinese summary within 75 octets without splitting characters", () => {
    const title = "學".repeat(100);
    const ics = buildIcs([{ uid: "a@x", title, start: NOW, end: NOW }], NOW);
    const lines = ics.split("\r\n");
    for (const line of lines) expect(octets(line)).toBeLessThanOrEqual(75);
    expect(lines.some((l) => l.startsWith(" "))).toBe(true);
    expect(unfold(ics)).toContain(`SUMMARY:${title}\r\n`);
  });
});
