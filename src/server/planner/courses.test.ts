// @vitest-environment node
import { eq, sql } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { openDb, type Db } from "../db/client";
import { blocks, items } from "../db/schema";
import {
  addSession,
  createCommitment,
  createCourse,
  deleteCommitment,
  deleteCourse,
  deleteSession,
  listCommitments,
  listCourses,
} from "./courses";

const revision = (db: Db) =>
  Number(
    db.get<{ value: string }>(
      sql`SELECT value FROM meta WHERE key = 'calendar_revision'`,
    ).value,
  );

const slot = { weekday: 1, startTime: "08:10", endTime: "10:00" };

describe("course repository", () => {
  it("deleting a course removes its sessions and keeps its items and blocks", () => {
    const db = openDb(":memory:");
    const courseId = createCourse(db, { name: "微積分", color: "#112233" });
    addSession(db, { courseId, ...slot });
    addSession(db, { courseId, ...slot, weekday: 3 });
    db.insert(items)
      .values({
        id: "i1",
        kind: "assignment",
        title: "作業",
        courseId,
        createdAt: "2026-11-01T00:00:00Z",
      })
      .run();
    db.insert(blocks)
      .values({
        id: "b1",
        itemId: "i1",
        start: "2026-11-02T01:00:00Z",
        end: "2026-11-02T02:00:00Z",
      })
      .run();

    expect(listCourses(db)[0]?.sessions).toHaveLength(2);
    deleteCourse(db, courseId);

    expect(listCourses(db)).toEqual([]);
    const item = db.select().from(items).where(eq(items.id, "i1")).get();
    expect(item?.courseId).toBeNull();
    expect(db.select().from(blocks).all()).toHaveLength(1);
  });

  it("every write bumps the revision by exactly 1", () => {
    const db = openDb(":memory:");
    const step = <T>(fn: () => T): T => {
      const before = revision(db);
      const out = fn();
      expect(revision(db)).toBe(before + 1);
      return out;
    };
    const courseId = step(() =>
      createCourse(db, { name: "物理", color: "#445566" }),
    );
    const sessionId = step(() => addSession(db, { courseId, ...slot }));
    step(() => deleteSession(db, sessionId));
    const commitmentId = step(() =>
      createCommitment(db, { title: "打工", kind: "job", ...slot }),
    );
    expect(listCommitments(db)).toHaveLength(1);
    step(() => deleteCommitment(db, commitmentId));
    step(() => deleteCourse(db, courseId));
  });

  it("does not bump the revision when a write fails", () => {
    const db = openDb(":memory:");
    expect(() => addSession(db, { courseId: "missing", ...slot })).toThrow();
    expect(revision(db)).toBe(0);
  });
});
