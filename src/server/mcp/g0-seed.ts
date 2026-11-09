import type { Db } from "../db/client";
import * as s from "../db/schema";
import { updateSettings } from "../planner/settings";

/** The shape of `eval/agent/seed.json`, the frozen G0 data set. */
export type G0Seed = {
  now: string;
  semester: { start: string; end: string };
  settings: { studyWindow: { start: string; end: string } };
  courses: { id: string; name: string; code: string; color: string }[];
  classSessions: {
    id: string;
    courseId: string;
    weekday: number;
    start: string;
    end: string;
    location: string | null;
  }[];
  classSkips: { sessionId: string; date: string }[];
  commitments: {
    id: string;
    title: string;
    weekday: number;
    start: string;
    end: string;
    kind: "job" | "club" | "other";
  }[];
  calendarSources: {
    id: string;
    kind: "ics_file" | "ics_url";
    role: "busy" | "deadlines";
    label: string;
  }[];
  importedEvents: {
    id: string;
    sourceId: string;
    uid: string;
    title: string;
    start: string;
    end: string;
    allDay: boolean;
  }[];
  items: {
    id: string;
    kind: "assignment" | "exam" | "other";
    title: string;
    courseId: string | null;
    due: string | null;
    notes: string;
    estimateMin: number | null;
    status: "open" | "done" | "dropped";
    origin: "manual" | "capture" | "ics" | "agent";
  }[];
  steps: {
    id: string;
    itemId: string;
    title: string;
    minutes: number;
    order: number;
    status: "todo" | "done" | "dropped";
  }[];
  blocks: {
    id: string;
    itemId: string;
    stepId: string | null;
    start: string;
    end: string;
    status: "planned" | "done" | "missed" | "cancelled";
    reviewedAt?: string;
  }[];
};

/** Instants are stored as UTC ISO strings, whatever offset the seed wrote. */
const utc = (iso: string): string => new Date(iso).toISOString();

/**
 * Loads the G0 seed into an empty database, keeping the seed's ids. The seed's single study
 * window applies to all seven weekdays. Does not touch the clock: callers use `seed.now`.
 */
export function seedFromG0(db: Db, seed: G0Seed): void {
  const window = seed.settings.studyWindow;
  const createdAt = utc(seed.now);
  updateSettings(db, {
    semesterStart: seed.semester.start,
    semesterEnd: seed.semester.end,
    studyWindows: Object.fromEntries(
      ["1", "2", "3", "4", "5", "6", "7"].map((day) => [day, window]),
    ) as s.StudyWindows,
  });
  db.transaction((tx) => {
    for (const c of seed.courses) tx.insert(s.courses).values(c).run();
    for (const x of seed.classSessions) {
      tx.insert(s.classSessions)
        .values({
          id: x.id,
          courseId: x.courseId,
          weekday: x.weekday,
          startTime: x.start,
          endTime: x.end,
          location: x.location,
        })
        .run();
    }
    for (const k of seed.classSkips) tx.insert(s.classSkips).values(k).run();
    for (const m of seed.commitments) {
      tx.insert(s.commitments)
        .values({
          id: m.id,
          title: m.title,
          kind: m.kind,
          weekday: m.weekday,
          startTime: m.start,
          endTime: m.end,
        })
        .run();
    }
    for (const src of seed.calendarSources) {
      tx.insert(s.calendarSources)
        .values({ ...src, createdAt })
        .run();
    }
    for (const e of seed.importedEvents) {
      tx.insert(s.importedEvents)
        .values({
          id: e.id,
          sourceId: e.sourceId,
          eventKey: e.uid,
          title: e.title,
          start: utc(e.start),
          end: utc(e.end),
          allDay: e.allDay,
        })
        .run();
    }
    for (const i of seed.items) {
      tx.insert(s.items)
        .values({
          id: i.id,
          kind: i.kind,
          title: i.title,
          courseId: i.courseId,
          due: i.due === null ? null : utc(i.due),
          notes: i.notes,
          estimateMinutes: i.estimateMin,
          status: i.status,
          origin: i.origin,
          createdAt,
        })
        .run();
    }
    for (const st of seed.steps) {
      tx.insert(s.steps)
        .values({
          id: st.id,
          itemId: st.itemId,
          title: st.title,
          minutes: st.minutes,
          position: st.order,
          status: st.status,
        })
        .run();
    }
    for (const b of seed.blocks) {
      tx.insert(s.blocks)
        .values({
          id: b.id,
          itemId: b.itemId,
          stepId: b.stepId,
          start: utc(b.start),
          end: utc(b.end),
          status: b.status,
          reviewedAt: b.reviewedAt === undefined ? null : utc(b.reviewedAt),
        })
        .run();
    }
  });
}
