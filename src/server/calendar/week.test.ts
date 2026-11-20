// @vitest-environment node
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { checkCandidate, toBusy } from "@/lib/slots";
import { localToUtcMs } from "@/lib/time";
import { openDb, type Db } from "../db/client";
import * as s from "../db/schema";
import { getWeek } from "./week";

const TZ = "Asia/Taipei";

let db: Db;

function seed(withSemester = true) {
  db = openDb(":memory:");
  if (withSemester) {
    db.update(s.settings)
      .set({ semesterStart: "2026-09-14", semesterEnd: "2027-01-10" })
      .where(eq(s.settings.id, 1))
      .run();
  }
  db.insert(s.courses)
    .values({ id: "c1", name: "統計學", code: null, color: "#3b82f6" })
    .run();
  db.insert(s.classSessions)
    .values([
      {
        id: "s-tue",
        courseId: "c1",
        weekday: 2,
        startTime: "08:10",
        endTime: "10:00",
        location: "A101",
      },
      {
        id: "s-thu",
        courseId: "c1",
        weekday: 4,
        startTime: "08:10",
        endTime: "10:00",
        location: null,
      },
    ])
    .run();
  db.insert(s.commitments)
    .values({
      id: "m1",
      title: "打工",
      kind: "job",
      weekday: 3,
      startTime: "19:00",
      endTime: "21:00",
    })
    .run();
  db.insert(s.items)
    .values({
      id: "i1",
      kind: "assignment",
      title: "期中報告",
      courseId: "c1",
      createdAt: "2026-11-01T00:00:00.000Z",
    })
    .run();
  db.insert(s.steps)
    .values({
      id: "st1",
      itemId: "i1",
      title: "找資料",
      minutes: 60,
      position: 0,
    })
    .run();
  db.insert(s.blocks)
    .values([
      {
        id: "b1",
        itemId: "i1",
        stepId: "st1",
        start: "2026-11-18T01:00:00.000Z",
        end: "2026-11-18T02:00:00.000Z",
      },
      {
        id: "b-cancelled",
        itemId: "i1",
        stepId: null,
        start: "2026-11-18T03:00:00.000Z",
        end: "2026-11-18T04:00:00.000Z",
        status: "cancelled",
      },
    ])
    .run();
}

describe("getWeek", () => {
  beforeEach(() => seed());

  it("assembles classes, commitments, blocks and windows for a week", () => {
    const week = getWeek(db, "2026-11-16", TZ);
    expect(week.days).toEqual([
      "2026-11-16",
      "2026-11-17",
      "2026-11-18",
      "2026-11-19",
      "2026-11-20",
      "2026-11-21",
      "2026-11-22",
    ]);
    const classes = week.events.filter((e) => e.kind === "class");
    expect(classes.map((e) => e.id).sort()).toEqual([
      "s-thu:2026-11-19",
      "s-tue:2026-11-17",
    ]);
    const tue = classes.find((e) => e.id === "s-tue:2026-11-17");
    expect(tue).toMatchObject({
      title: "統計學",
      sessionId: "s-tue",
      color: "#3b82f6",
      location: "A101",
      start: localToUtcMs("2026-11-17", "08:10", TZ),
      end: localToUtcMs("2026-11-17", "10:00", TZ),
    });
    const commitments = week.events.filter((e) => e.kind === "commitment");
    expect(commitments).toHaveLength(1);
    expect(commitments[0]).toMatchObject({
      id: "m1:2026-11-18",
      title: "打工",
      start: localToUtcMs("2026-11-18", "19:00", TZ),
    });
    const blocks = week.events.filter((e) => e.kind === "block");
    expect(blocks).toEqual([
      {
        id: "b1",
        kind: "block",
        title: "統計學：找資料",
        start: Date.parse("2026-11-18T01:00:00.000Z"),
        end: Date.parse("2026-11-18T02:00:00.000Z"),
        color: "#3b82f6",
        itemId: "i1",
        stepId: "st1",
        blockStatus: "planned",
      },
    ]);
    expect(week.windows).toHaveLength(7);
    expect(week.windows[0]).toEqual({
      start: localToUtcMs("2026-11-16", "08:00", TZ),
      end: localToUtcMs("2026-11-16", "23:00", TZ),
    });
    expect(week.semesterSet).toBe(true);
    expect(week.semesterWeek).toBe(10);
  });

  it("omits a skipped class occurrence", () => {
    db.insert(s.classSkips)
      .values({ sessionId: "s-thu", date: "2026-11-19" })
      .run();
    const ids = getWeek(db, "2026-11-16", TZ)
      .events.filter((e) => e.kind === "class")
      .map((e) => e.id);
    expect(ids).toEqual(["s-tue:2026-11-17"]);
  });

  it("has no classes after the semester ends but keeps commitments", () => {
    const week = getWeek(db, "2027-01-11", TZ);
    expect(week.events.filter((e) => e.kind === "class")).toHaveLength(0);
    expect(week.events.filter((e) => e.kind === "commitment")).toHaveLength(1);
  });

  it("uses the item title and no prefix for a course-less item without steps", () => {
    db.insert(s.items)
      .values({
        id: "i2",
        kind: "other",
        title: "社團報名",
        createdAt: "2026-11-01T00:00:00.000Z",
      })
      .run();
    db.insert(s.blocks)
      .values({
        id: "b2",
        itemId: "i2",
        start: "2026-11-20T01:00:00.000Z",
        end: "2026-11-20T02:00:00.000Z",
      })
      .run();
    const b2 = getWeek(db, "2026-11-16", TZ).events.find((e) => e.id === "b2");
    expect(b2).toMatchObject({ title: "社團報名", color: null });
  });

  it("only includes blocks overlapping the week", () => {
    db.insert(s.blocks)
      .values({
        id: "b-next",
        itemId: "i1",
        start: "2026-11-22T16:00:00.000Z", // Mon 11/23 00:00 Taipei
        end: "2026-11-22T17:00:00.000Z",
      })
      .run();
    const ids = getWeek(db, "2026-11-16", TZ)
      .events.filter((e) => e.kind === "block")
      .map((e) => e.id);
    expect(ids).toEqual(["b1"]);
  });

  it("skips windows for days with no study window", () => {
    const windows = JSON.parse(
      db.select().from(s.settings).get()!.studyWindows,
    ) as s.StudyWindows;
    windows["7"] = null;
    db.update(s.settings)
      .set({ studyWindows: JSON.stringify(windows) })
      .run();
    expect(getWeek(db, "2026-11-16", TZ).windows).toHaveLength(6);
  });
});

describe("getWeek without a semester", () => {
  it("still shows classes, with a null semester week", () => {
    seed(false);
    const week = getWeek(db, "2026-11-16", TZ);
    expect(week.semesterSet).toBe(false);
    expect(week.semesterWeek).toBeNull();
    expect(week.events.filter((e) => e.kind === "class")).toHaveLength(2);
    expect(week.events.filter((e) => e.kind === "commitment")).toHaveLength(1);
  });
});

describe("getWeek with only a semester start", () => {
  it("hides classes before the start and shows them after", () => {
    seed(false);
    db.update(s.settings).set({ semesterStart: "2026-11-20" }).run();
    const classes = getWeek(db, "2026-11-16", TZ).events.filter(
      (e) => e.kind === "class",
    );
    expect(classes).toHaveLength(0);
    expect(
      getWeek(db, "2026-11-23", TZ).events.filter((e) => e.kind === "class"),
    ).toHaveLength(2);
  });
});

describe("getWeek semester week", () => {
  it("is null when only the start is set", () => {
    seed(false);
    db.update(s.settings)
      .set({ semesterStart: "2026-09-14" })
      .where(eq(s.settings.id, 1))
      .run();
    expect(getWeek(db, "2026-11-16", TZ).semesterWeek).toBeNull();
  });

  it("is null after the week of the semester end", () => {
    seed();
    expect(getWeek(db, "2027-01-04", TZ).semesterWeek).toBe(17);
    expect(getWeek(db, "2027-01-11", TZ).semesterWeek).toBeNull();
  });

  describe("imported events", () => {
    beforeEach(() => seed());

    function source(id: string, role: "busy" | "deadlines") {
      db.insert(s.calendarSources)
        .values({
          id,
          label: id,
          kind: "ics_file",
          role,
          createdAt: "2026-11-01T00:00:00.000Z",
        })
        .run();
    }
    function imported(
      id: string,
      sourceId: string,
      title: string,
      start: number,
      end: number,
      allDay = false,
    ) {
      db.insert(s.importedEvents)
        .values({
          id,
          sourceId,
          eventKey: id,
          title,
          start: new Date(start).toISOString(),
          end: new Date(end).toISOString(),
          allDay,
        })
        .run();
    }

    it("includes timed and all-day imported events, sorted by start then end", () => {
      source("src", "busy");
      imported(
        "ev-timed",
        "src",
        "社團迎新",
        localToUtcMs("2026-11-18", "01:00", TZ),
        localToUtcMs("2026-11-18", "03:00", TZ),
      );
      imported(
        "ev-day",
        "src",
        "校慶",
        localToUtcMs("2026-11-20", "00:00", TZ),
        localToUtcMs("2026-11-21", "00:00", TZ),
        true,
      );
      const week = getWeek(db, "2026-11-16", TZ);
      expect(week.events.filter((e) => e.kind === "imported")).toEqual([
        {
          id: "ev-timed",
          kind: "imported",
          title: "社團迎新",
          start: localToUtcMs("2026-11-18", "01:00", TZ),
          end: localToUtcMs("2026-11-18", "03:00", TZ),
          color: null,
          allDay: false,
        },
        {
          id: "ev-day",
          kind: "imported",
          title: "校慶",
          start: localToUtcMs("2026-11-20", "00:00", TZ),
          end: localToUtcMs("2026-11-21", "00:00", TZ),
          color: null,
          allDay: true,
        },
      ]);
      const spans = week.events.map((e) => [e.start, e.end]);
      expect(spans).toEqual(
        [...spans].sort((a, b) => a[0]! - b[0]! || a[1]! - b[1]!),
      );
    });

    it("orders identical spans by id", () => {
      source("src", "busy");
      const start = localToUtcMs("2026-11-18", "09:00", TZ);
      const end = localToUtcMs("2026-11-18", "10:00", TZ);
      imported("ev-b", "src", "乙", start, end);
      imported("ev-a", "src", "甲", start, end);
      const ids = getWeek(db, "2026-11-16", TZ)
        .events.filter((e) => e.kind === "imported")
        .map((e) => e.id);
      expect(ids).toEqual(["ev-a", "ev-b"]);
    });

    it("keeps an event overlapping the week and drops outside ones and deadline sources", () => {
      source("src", "busy");
      source("dl", "deadlines");
      imported(
        "spans-in",
        "src",
        "跨週開始",
        localToUtcMs("2026-11-15", "22:00", TZ),
        localToUtcMs("2026-11-16", "01:00", TZ),
      );
      imported(
        "ends-at-start",
        "src",
        "剛好結束",
        localToUtcMs("2026-11-15", "22:00", TZ),
        localToUtcMs("2026-11-16", "00:00", TZ),
      );
      imported(
        "starts-at-end",
        "src",
        "下週",
        localToUtcMs("2026-11-23", "00:00", TZ),
        localToUtcMs("2026-11-23", "01:00", TZ),
      );
      imported(
        "dl-ev",
        "dl",
        "截止",
        localToUtcMs("2026-11-18", "10:00", TZ),
        localToUtcMs("2026-11-18", "11:00", TZ),
      );
      const ids = getWeek(db, "2026-11-16", TZ)
        .events.filter((e) => e.kind === "imported")
        .map((e) => e.id);
      expect(ids).toEqual(["spans-in"]);
    });

    it("treats timed imported events as busy and all-day ones as not", () => {
      source("src", "busy");
      imported(
        "ev-timed",
        "src",
        "社團迎新",
        localToUtcMs("2026-11-18", "09:00", TZ),
        localToUtcMs("2026-11-18", "11:00", TZ),
      );
      imported(
        "ev-day",
        "src",
        "校慶",
        localToUtcMs("2026-11-20", "00:00", TZ),
        localToUtcMs("2026-11-21", "00:00", TZ),
        true,
      );
      const week = getWeek(db, "2026-11-16", TZ);
      const busy = toBusy(week.events);
      expect(busy.map((b) => b.id)).not.toContain("ev-day");
      const check = checkCandidate(
        {
          start: localToUtcMs("2026-11-18", "10:00", TZ),
          end: localToUtcMs("2026-11-18", "11:00", TZ),
        },
        { busy, windows: week.windows },
      );
      expect(check.status).toBe("clash");
      expect(check.status === "clash" && check.clashes[0]?.title).toBe(
        "社團迎新",
      );
      const dayCheck = checkCandidate(
        {
          start: localToUtcMs("2026-11-20", "10:00", TZ),
          end: localToUtcMs("2026-11-20", "11:00", TZ),
        },
        { busy, windows: week.windows },
      );
      expect(dayCheck.status).toBe("ok");
    });
  });
});
