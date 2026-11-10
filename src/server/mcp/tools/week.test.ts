// @vitest-environment node
import { eq } from "drizzle-orm";
import { openDb } from "../../db/client";
import { calendarSources, importedEvents } from "../../db/schema";
import { seedFromG0 } from "../g0-seed";
import { ToolError } from "../protocol";
import { getWeek } from "./week";
import { SMALL_NOW, SMALL_TZ, smallWeek } from "./small-week";

const db = openDb(":memory:");
seedFromG0(db, smallWeek);
const call = (args: unknown) =>
  getWeek.run(db, getWeek.input.parse(args), { tz: SMALL_TZ, now: SMALL_NOW });

describe("get_week", () => {
  it("groups a two-day range by day", () => {
    expect(call({ from: "2026-11-12", to: "2026-11-13" })).toEqual({
      from: "2026-11-12",
      to: "2026-11-13",
      days: [
        {
          date: "2026-11-12",
          weekday: "Thu",
          classes: [
            {
              sessionId: "cs_thu",
              course: "微積分",
              courseId: "crs_a",
              start: "2026-11-12T15:10:00+08:00",
              end: "2026-11-12T17:00:00+08:00",
              location: "理學院 B101",
              skipped: false,
            },
          ],
          commitments: [],
          importedEvents: [],
          blocks: [],
        },
        {
          date: "2026-11-13",
          weekday: "Fri",
          classes: [
            {
              sessionId: "cs_fri",
              course: "微積分",
              courseId: "crs_a",
              start: "2026-11-13T10:10:00+08:00",
              end: "2026-11-13T12:00:00+08:00",
              location: null,
              skipped: false,
            },
          ],
          commitments: [],
          importedEvents: [],
          blocks: [
            {
              id: "b2",
              itemId: "itm_a",
              stepId: "s2",
              title: "作業四：第6至10題",
              start: "2026-11-13T09:00:00+08:00",
              end: "2026-11-13T10:00:00+08:00",
              status: "planned",
            },
          ],
        },
      ],
    });
  });

  it("defaults to seven days from the first day", () => {
    const out = call({ from: "2026-11-09" }) as { to: string; days: unknown[] };
    expect(out.to).toBe("2026-11-15");
    expect(out.days).toHaveLength(7);
  });

  it("lists commitments and imported events on their days", () => {
    const out = call({ from: "2026-11-14", to: "2026-11-16" }) as {
      days: { commitments: unknown[]; importedEvents: unknown[] }[];
    };
    expect(out.days[0]?.importedEvents).toEqual([
      {
        id: "ev_a",
        title: "家族聚餐",
        start: "2026-11-14T10:00:00+08:00",
        end: "2026-11-14T11:00:00+08:00",
        allDay: false,
      },
    ]);
    expect(out.days[2]?.commitments).toEqual([
      {
        id: "cmt_club",
        title: "吉他社社課",
        kind: "club",
        start: "2026-11-16T13:00:00+08:00",
        end: "2026-11-16T15:00:00+08:00",
      },
    ]);
  });

  it("spans two calendar weeks and shows a skipped class as skipped", () => {
    const out = call({ from: "2026-11-15", to: "2026-11-24" }) as {
      days: {
        date: string;
        classes: { sessionId: string; skipped: boolean }[];
        commitments: { id: string }[];
      }[];
    };
    expect(
      out.days.map((d) => [
        d.date,
        d.classes.map((c) => `${c.sessionId}${c.skipped ? "!" : ""}`),
        d.commitments.map((c) => c.id),
      ]),
    ).toEqual([
      ["2026-11-15", [], []],
      ["2026-11-16", [], ["cmt_club"]],
      ["2026-11-17", [], []],
      ["2026-11-18", [], []],
      ["2026-11-19", ["cs_thu!"], []],
      ["2026-11-20", ["cs_fri"], []],
      ["2026-11-21", [], []],
      ["2026-11-22", [], []],
      ["2026-11-23", [], ["cmt_club"]],
      ["2026-11-24", [], []],
    ]);
  });

  it("rejects bad ranges with zh-Hant messages", () => {
    expect(() => call({ from: "2026-11-12", to: "2026-11-26" })).toThrow(
      new ToolError("查詢範圍最多 14 天"),
    );
    expect(() => call({ from: "2026-11-12", to: "2026-11-11" })).toThrow(
      ToolError,
    );
    expect(() => call({ from: "2026-02-31" })).toThrow(ToolError);
    expect(() => call({ from: "tomorrow" })).toThrow(ToolError);
  });

  it("accepts exactly 14 days", () => {
    const out = call({ from: "2026-11-12", to: "2026-11-25" }) as {
      days: unknown[];
    };
    expect(out.days).toHaveLength(14);
  });

  it("lists a multi-day imported event on every day it occupies", () => {
    const own = openDb(":memory:");
    seedFromG0(own, smallWeek);
    const source = own
      .select()
      .from(calendarSources)
      .where(eq(calendarSources.role, "busy"))
      .get();
    if (!source) throw new Error("setup failed");
    own
      .insert(importedEvents)
      .values({
        id: "ev_trip",
        sourceId: source.id,
        eventKey: "trip",
        title: "畢業旅行",
        // All day 11/25 through 11/27, Taipei.
        start: "2026-11-24T16:00:00.000Z",
        end: "2026-11-27T16:00:00.000Z",
        allDay: true,
      })
      .run();
    // The range starts after the event began.
    const out = getWeek.run(
      own,
      getWeek.input.parse({ from: "2026-11-26", to: "2026-11-28" }),
      { tz: SMALL_TZ, now: SMALL_NOW },
    ) as { days: { date: string; importedEvents: { id: string }[] }[] };
    expect(
      out.days.map((d) => [d.date, d.importedEvents.map((e) => e.id)]),
    ).toEqual([
      ["2026-11-26", ["ev_trip"]],
      ["2026-11-27", ["ev_trip"]],
      ["2026-11-28", []],
    ]);
  });
});
