import { eq } from "drizzle-orm";
import { ulid } from "ulid";
import { bumpRevision, type Db } from "../db/client";
import { classSessions, commitments, courses } from "../db/schema";
import type { CommitmentInput, CourseInput, SessionInput } from "./validation";

export type Course = typeof courses.$inferSelect;
export type Session = typeof classSessions.$inferSelect;
export type Commitment = typeof commitments.$inferSelect;

export function createCourse(db: Db, input: CourseInput): string {
  const id = ulid();
  db.transaction((tx) => {
    tx.insert(courses)
      .values({
        id,
        name: input.name,
        code: input.code ?? null,
        color: input.color,
      })
      .run();
    bumpRevision(tx);
  });
  return id;
}

export function deleteCourse(db: Db, id: string): void {
  db.transaction((tx) => {
    tx.delete(courses).where(eq(courses.id, id)).run();
    bumpRevision(tx);
  });
}

export function addSession(db: Db, input: SessionInput): string {
  const id = ulid();
  db.transaction((tx) => {
    tx.insert(classSessions)
      .values({
        id,
        courseId: input.courseId,
        weekday: input.weekday,
        startTime: input.startTime,
        endTime: input.endTime,
        location: input.location ?? null,
      })
      .run();
    bumpRevision(tx);
  });
  return id;
}

export function deleteSession(db: Db, id: string): void {
  db.transaction((tx) => {
    tx.delete(classSessions).where(eq(classSessions.id, id)).run();
    bumpRevision(tx);
  });
}

export function createCommitment(db: Db, input: CommitmentInput): string {
  const id = ulid();
  db.transaction((tx) => {
    tx.insert(commitments)
      .values({ id, ...input })
      .run();
    bumpRevision(tx);
  });
  return id;
}

export function deleteCommitment(db: Db, id: string): void {
  db.transaction((tx) => {
    tx.delete(commitments).where(eq(commitments.id, id)).run();
    bumpRevision(tx);
  });
}

const byWeekdayThenStart = (
  a: { weekday: number; startTime: string },
  b: { weekday: number; startTime: string },
) => a.weekday - b.weekday || a.startTime.localeCompare(b.startTime);

export function listCourses(db: Db): Array<Course & { sessions: Session[] }> {
  const sessions = db.select().from(classSessions).all();
  return db
    .select()
    .from(courses)
    .orderBy(courses.name)
    .all()
    .map((course) => ({
      ...course,
      sessions: sessions
        .filter((s) => s.courseId === course.id)
        .sort(byWeekdayThenStart),
    }));
}

export function listCommitments(db: Db): Commitment[] {
  return db.select().from(commitments).all().sort(byWeekdayThenStart);
}
