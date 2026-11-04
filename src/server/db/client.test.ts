// @vitest-environment node
import { describe, expect, it } from "vitest";
import { bumpRevision, openDb } from "./client";
import { classSessions, settings, type StudyWindows } from "./schema";

describe("database", () => {
  it("creates the schema with default settings and revision 0", () => {
    const db = openDb(":memory:");
    const s = db.select().from(settings).get();
    expect(s?.id).toBe(1);
    expect((JSON.parse(s!.studyWindows) as StudyWindows)["1"]).toEqual({
      start: "08:00",
      end: "23:00",
    });
    expect(bumpRevision(db)).toBe(1);
    expect(bumpRevision(db)).toBe(2);
  });

  it("enforces foreign keys", () => {
    const db = openDb(":memory:");
    expect(() =>
      db
        .insert(classSessions)
        .values({
          id: "x",
          courseId: "missing",
          weekday: 1,
          startTime: "08:10",
          endTime: "10:00",
        })
        .run(),
    ).toThrow();
  });
});
