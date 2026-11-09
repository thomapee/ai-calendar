import type { Db } from "../../db/client";
import * as s from "../../db/schema";

type CourseRow = { id: string; name: string; code: string | null };

/** A course matches by id, a part of its name, or its code (case-insensitive). */
function matches(c: CourseRow, query: string): boolean {
  const q = query.toLowerCase();
  return (
    c.id === query ||
    c.name.toLowerCase().includes(q) ||
    c.code?.toLowerCase() === q
  );
}

/** The trimmed query, or undefined when it is empty (no filter). */
export function courseQuery(raw: string | undefined): string | undefined {
  const q = raw?.trim();
  return q ? q : undefined;
}

/** The course a query names: an exact id, code or name, else the only match, else undefined. */
export function namedCourse(db: Db, query: string): CourseRow | undefined {
  const all = matchingCourses(db, query);
  const q = query.toLowerCase();
  const exact = all.find(
    (c) =>
      c.id === query ||
      c.code?.toLowerCase() === q ||
      c.name.toLowerCase() === q,
  );
  return exact ?? (all.length === 1 ? all[0] : undefined);
}

export function matchingCourses(db: Db, query: string): CourseRow[] {
  return db
    .select({ id: s.courses.id, name: s.courses.name, code: s.courses.code })
    .from(s.courses)
    .all()
    .filter((c) => matches(c, query));
}
