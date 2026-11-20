// @vitest-environment node
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { localToUtcMs } from "@/lib/time";
import { openDb, type Db } from "../db/client";
import * as s from "../db/schema";
import { collectExport } from "./export";
import { parseIcs } from "./parse";
import { buildIcs } from "./write";

const TZ = "Asia/Taipei";
const NOW = localToUtcMs("2026-11-05", "12:00", TZ);

function seed(withSemester = true): Db {
  const db = openDb(":memory:");
  if (withSemester) {
    db.update(s.settings)
      .set({ semesterStart: "2026-11-02", semesterEnd: "2026-11-15" })
      .where(eq(s.settings.id, 1))
      .run();
  }
  db.insert(s.courses)
    .values({ id: "c1", name: "統計學", code: null, color: "#3b82f6" })
    .run();
  db.insert(s.classSessions)
    .values({
      id: "s1",
      courseId: "c1",
      weekday: 2,
      startTime: "08:10",
      endTime: "10:00",
      location: "A101",
    })
    .run();
  db.insert(s.classSkips).values({ sessionId: "s1", date: "2026-11-10" }).run();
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
    .values([
      {
        id: "i1",
        kind: "assignment",
        title: "作業一",
        courseId: "c1",
        due: "2026-11-20T15:59:00.000Z",
        createdAt: "2026-11-01T00:00:00.000Z",
      },
      {
        id: "i2",
        kind: "assignment",
        title: "已完成",
        due: "2026-11-21T15:59:00.000Z",
        status: "done",
        createdAt: "2026-11-01T00:00:00.000Z",
      },
    ])
    .run();
  db.insert(s.steps)
    .values({
      id: "st1",
      itemId: "i1",
      title: "讀第三章",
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
        start: "2026-11-06T02:00:00.000Z",
        end: "2026-11-06T03:00:00.000Z",
      },
      {
        id: "b2",
        itemId: "i1",
        start: "2026-11-07T02:00:00.000Z",
        end: "2026-11-07T03:00:00.000Z",
        status: "done",
      },
      {
        id: "b3",
        itemId: "i1",
        start: "2026-11-08T02:00:00.000Z",
        end: "2026-11-08T03:00:00.000Z",
        status: "cancelled",
      },
    ])
    .run();
  return db;
}

describe("collectExport", () => {
  it("collects classes, commitments, deadlines and blocks with stable UIDs", () => {
    const db = seed();
    const events = collectExport(db, TZ, NOW);
    const uids = events.map((e) => e.uid);
    expect(uids).toEqual(collectExport(db, TZ, NOW).map((e) => e.uid));
    expect(new Set(uids).size).toBe(uids.length);

    expect(uids).toContain("class-s1-2026-11-03@student-planner");
    expect(uids).not.toContain("class-s1-2026-11-10@student-planner");
    expect(uids).toContain("commit-m1-2026-11-04@student-planner");
    expect(uids).toContain("due-i1@student-planner");
    expect(uids).not.toContain("due-i2@student-planner");
    expect(uids).toContain("block-b1@student-planner");
    expect(uids).toContain("block-b2@student-planner");
    expect(uids).not.toContain("block-b3@student-planner");

    const byUid = new Map(events.map((e) => [e.uid, e]));
    expect(byUid.get("due-i1@student-planner")?.title).toBe("截止：作業一");
    expect(byUid.get("block-b1@student-planner")?.title).toBe(
      "統計學：讀第三章",
    );
    expect(byUid.get("block-b2@student-planner")?.title).toBe("統計學：作業一");
  });

  it("exports classes over the import window when the semester is not set", () => {
    const uids = collectExport(seed(false), TZ, NOW).map((e) => e.uid);
    expect(uids).not.toContain("class-s1-2026-10-27@student-planner");
    expect(uids).toContain("class-s1-2026-11-03@student-planner");
    expect(uids).not.toContain("class-s1-2026-11-10@student-planner");
    expect(uids).toContain("class-s1-2027-05-04@student-planner");
    expect(uids).not.toContain("class-s1-2027-05-11@student-planner");
  });

  it("applies only the semester bound that is set", () => {
    const db = seed(false);
    db.update(s.settings)
      .set({ semesterStart: "2026-11-09" })
      .where(eq(s.settings.id, 1))
      .run();
    const uids = collectExport(db, TZ, NOW).map((e) => e.uid);
    expect(uids).not.toContain("class-s1-2026-11-03@student-planner");
    expect(uids).toContain("class-s1-2026-11-17@student-planner");
    expect(uids).toContain("class-s1-2027-05-04@student-planner");
  });

  it("round-trips through parseIcs with the same titles and instants", () => {
    const events = collectExport(seed(), TZ, NOW);
    const parsed = parseIcs(
      buildIcs(events, NOW),
      { from: NOW - 30 * 86_400_000, to: NOW + 400 * 86_400_000 },
      TZ,
    );
    const norm = (list: { title: string; start: number; end: number }[]) =>
      list.map((e) => `${e.title}|${e.start}|${e.end}`).sort();
    expect(norm(parsed)).toEqual(norm(events));
  });
});
