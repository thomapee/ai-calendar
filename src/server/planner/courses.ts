import { and, eq } from "drizzle-orm";
import { ulid } from "ulid";
import { bumpRevision, type Db } from "../db/client";
import { classSessions, classSkips, commitments, courses } from "../db/schema";
import type {
  ActionResult,
  CommitmentInput,
  CourseInput,
  SessionInput,
} from "./validation";

export type Course = typeof courses.$inferSelect;
export type Session = typeof classSessions.$inferSelect;
export type SessionWithSkips = Session & { skips: string[] };
export type Commitment = typeof commitments.$inferSelect;

/** Inserts a course inside the caller's transaction; does not bump the revision. */
export function insertCourse(tx: Db, input: CourseInput): string {
  const id = ulid();
  tx.insert(courses)
    .values({
      id,
      name: input.name,
      code: input.code ?? null,
      color: input.color,
    })
    .run();
  return id;
}

export function createCourse(db: Db, input: CourseInput): string {
  return db.transaction((tx) => {
    const id = insertCourse(tx, input);
    bumpRevision(tx);
    return id;
  });
}

export function deleteCourse(db: Db, id: string): void {
  db.transaction((tx) => {
    tx.delete(courses).where(eq(courses.id, id)).run();
    bumpRevision(tx);
  });
}

/** Inserts a session inside the caller's transaction; does not bump the revision. */
export function insertSession(tx: Db, input: SessionInput): string {
  const id = ulid();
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
  return id;
}

export function addSession(db: Db, input: SessionInput): string {
  return db.transaction((tx) => {
    const id = insertSession(tx, input);
    bumpRevision(tx);
    return id;
  });
}

export function deleteSession(db: Db, id: string): void {
  db.transaction((tx) => {
    tx.delete(classSessions).where(eq(classSessions.id, id)).run();
    bumpRevision(tx);
  });
}

const NO_SUCH_SESSION = "找不到這堂課";

function sessionExists(tx: Pick<Db, "select">, id: string): boolean {
  return (
    tx
      .select({ id: classSessions.id })
      .from(classSessions)
      .where(eq(classSessions.id, id))
      .get() !== undefined
  );
}

/** The session's ISO weekday (1 = Monday), or null when it does not exist. */
export function sessionWeekday(
  tx: Pick<Db, "select">,
  id: string,
): number | null {
  return (
    tx
      .select({ weekday: classSessions.weekday })
      .from(classSessions)
      .where(eq(classSessions.id, id))
      .get()?.weekday ?? null
  );
}

/**
 * Skips the class occurrence inside the caller's transaction; does not bump the
 * revision. `changed` is false when the skip already existed.
 */
export function insertClassSkip(
  tx: Db,
  sessionId: string,
  date: string,
): ActionResult<{ changed: boolean }> {
  if (!sessionExists(tx, sessionId)) {
    return { ok: false, error: NO_SUCH_SESSION };
  }
  const { changes } = tx
    .insert(classSkips)
    .values({ sessionId, date })
    .onConflictDoNothing()
    .run();
  return { ok: true, data: { changed: changes > 0 } };
}

/** Skips the class occurrence of `sessionId` on local `date`; repeating it is harmless. */
export function addClassSkip(
  db: Db,
  sessionId: string,
  date: string,
): ActionResult {
  return db.transaction((tx) => {
    const r = insertClassSkip(tx, sessionId, date);
    if (!r.ok) return r;
    if (r.data.changed) bumpRevision(tx);
    return { ok: true, data: undefined };
  });
}

/** Restores a skipped occurrence. */
export function removeClassSkip(
  db: Db,
  sessionId: string,
  date: string,
): ActionResult {
  return db.transaction((tx) => {
    if (!sessionExists(tx, sessionId)) {
      return { ok: false, error: NO_SUCH_SESSION };
    }
    const { changes } = tx
      .delete(classSkips)
      .where(
        and(eq(classSkips.sessionId, sessionId), eq(classSkips.date, date)),
      )
      .run();
    if (changes > 0) bumpRevision(tx);
    return { ok: true, data: undefined };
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

export function listCourses(
  db: Db,
): Array<Course & { sessions: SessionWithSkips[] }> {
  const skips = db.select().from(classSkips).all();
  const sessions = db
    .select()
    .from(classSessions)
    .all()
    .map((s) => ({
      ...s,
      skips: skips
        .filter((k) => k.sessionId === s.id)
        .map((k) => k.date)
        .sort(),
    }));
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
