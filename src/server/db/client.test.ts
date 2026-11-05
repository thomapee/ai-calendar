// @vitest-environment node
import { describe, expect, it } from "vitest";
import { bumpRevision, openDb } from "./client";
import { eq } from "drizzle-orm";
import {
  calendarSources,
  classSessions,
  importedEvents,
  items,
  settings,
  type StudyWindows,
} from "./schema";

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

  describe("calendar sources", () => {
    const seedSource = (db: ReturnType<typeof openDb>) =>
      db
        .insert(calendarSources)
        .values({
          id: "s1",
          label: "School",
          kind: "ics_url",
          role: "busy",
          createdAt: "2026-11-05T00:00:00Z",
        })
        .run();
    const event = (id: string) => ({
      id,
      sourceId: "s1",
      eventKey: "uid-1",
      title: "Lecture",
      start: "2026-11-06T01:00:00Z",
      end: "2026-11-06T02:00:00Z",
    });

    it("rejects a duplicate (sourceId, eventKey) imported event", () => {
      const db = openDb(":memory:");
      seedSource(db);
      db.insert(importedEvents).values(event("e1")).run();
      expect(() =>
        db.insert(importedEvents).values(event("e2")).run(),
      ).toThrow();
      expect(db.select().from(importedEvents).get()?.allDay).toBe(false);
    });

    it("cascades imported events and nulls items.sourceId on source delete", () => {
      const db = openDb(":memory:");
      seedSource(db);
      db.insert(importedEvents).values(event("e1")).run();
      db.insert(items)
        .values({
          id: "i1",
          kind: "assignment",
          title: "HW",
          sourceId: "s1",
          eventKey: "uid-2",
          createdAt: "2026-11-05T00:00:00Z",
        })
        .run();
      db.delete(calendarSources).where(eq(calendarSources.id, "s1")).run();
      expect(db.select().from(importedEvents).all()).toEqual([]);
      expect(db.select().from(items).get()?.sourceId).toBeNull();
    });

    it("gives a new item empty provenance defaults", () => {
      const db = openDb(":memory:");
      db.insert(items)
        .values({
          id: "i1",
          kind: "other",
          title: "x",
          createdAt: "2026-11-05T00:00:00Z",
        })
        .run();
      const row = db.select().from(items).get();
      expect(row?.editedFields).toBe("[]");
      expect(row?.sourceRemoved).toBe(false);
    });
  });
});
