import type {
  TronClassCheckItem,
  TronClassCheckResult,
} from "../../shared/tronclass";
import type { Assignment, CalendarEvent, Data } from "../../shared/types";
import {
  asDict,
  asList,
  extractUploads,
  formatTime,
  htmlToText,
  num,
  str,
  type Dict,
  type TronClassUpload,
} from "./format";
import { firstOn, ncueTerm, type ClassTerm, type Meeting } from "./ncue";

/** 重新整理作業: TronClass JSON → a typed snapshot → a plan of changes, all without IO. */

export type RemoteUpload = {
  id: number;
  name: string;
  size: number | null;
  media: boolean;
};

export type RemoteHomework = {
  id: number;
  title: string;
  /** `YYYY-MM-DDTHH:MM` in Taipei time, or null. */
  due: string | null;
  description: string;
  submitted: boolean;
  /** When TronClass allows 補繳: until when, as `due` is written; else null. */
  makeUpUntil: string | null;
};

export type RemoteCourse = {
  id: number;
  /** The name without TronClass's semester and course number (`國文(一)`). */
  name: string;
  /** Why the course's homeworks could not be read. */
  error: string | null;
  homeworks: RemoteHomework[];
  /** The school's semester for this course, when its class times can be looked up. */
  term: ClassTerm | null;
};

export type RemoteSnapshot = { courses: RemoteCourse[] };

/** What the client fetched for one course, as TronClass sent it. */
export type RawCourse = {
  course: unknown;
  homeworks: unknown[];
  error: string | null;
};

export type RawSnapshot = { courses: RawCourse[] };

type Patch = Partial<
  Pick<Assignment, "title" | "due" | "description" | "status" | "makeUpUntil">
>;

export type NewAssignment = Pick<
  Assignment,
  "id" | "courseId" | "title" | "due" | "description" | "status" | "makeUpUntil"
> & { tronclassId: number };

export type SyncPlan = {
  newCourses: { id: string; name: string; tronclassId: number }[];
  newAssignments: NewAssignment[];
  updates: { id: string; patch: Patch }[];
  /** New courses whose class times are to be looked up (`classTimesPending`). */
  pending: number[];
  errors: TronClassCheckResult["errors"];
  summary: Pick<
    TronClassCheckResult,
    "newCourses" | "newAssignments" | "updatedAssignments" | "submitted"
  >;
};

const DESCRIPTION_MAX = 2000;

const clip = (text: string, max: number): string =>
  text.length > max ? `${text.slice(0, max)}…` : text;

/** A TronClass time as a 作業 截止 (`YYYY-MM-DDTHH:MM`); a date alone is due at 23:59. */
function dueOf(raw: unknown): string | null {
  const t = formatTime(raw);
  const m = /^(\d{4}-\d{2}-\d{2})(?: (\d{2}:\d{2}))?$/.exec(t);
  return m ? `${m[1]}T${m[2] ?? "23:59"}` : null;
}

function uploadsOf(list: unknown): RemoteUpload[] {
  return extractUploads(list).map((u: TronClassUpload) => ({
    id: u.id,
    name: u.name,
    size: u.size,
    media: u.media,
  }));
}

/** `/api/courses/{id}/activities`: each has a `type`; a `material`'s files are its `uploads`. */
const materialsOf = (activities: unknown[]): RemoteUpload[] =>
  asList(activities)
    .filter((a) => str(a.type) === "material")
    .flatMap((a) => uploadsOf(a.uploads));

/** What 下載教材 and 下載作業 read of a course: its 教材 and each homework's attachments. */
export function parseCourseFiles(raw: {
  homeworks: unknown[];
  activities: unknown[];
}): { materials: RemoteUpload[]; homeworks: Map<number, RemoteUpload[]> } {
  const homeworks = new Map<number, RemoteUpload[]>();
  for (const hw of asList(raw.homeworks)) {
    const id = num(hw.id);
    if (id !== null) homeworks.set(id, uploadsOf(hw.uploads));
  }
  return { materials: materialsOf(raw.activities), homeworks };
}

/**
 * One of `/api/courses/{id}/homework-activities`' `homework_activities`: `id`, `title`,
 * `end_time`/`deadline`, `data.description`, `submitted`, and for 補繳 `can_make_up_homework`
 * with `make_up_closed_time` (then `deadline` is that time too, so `end_time` comes first).
 */
function parseHomework(hw: Dict, id: number): RemoteHomework {
  return {
    id,
    title: str(hw.title),
    due: dueOf(hw.end_time || hw.deadline),
    description: clip(
      htmlToText(str(asDict(hw.data)?.description)),
      DESCRIPTION_MAX,
    ),
    submitted: hw.submitted === true,
    makeUpUntil:
      hw.can_make_up_homework === true ? dueOf(hw.make_up_closed_time) : null,
  };
}

/**
 * A TronClass course name without its semester code and course number: `1151-國文(一)-00309` →
 * `國文(一)`. Any other shape is kept as it is.
 */
export function cleanCourseName(name: string): string {
  return /^\d{3,5}-(.+)-[0-9A-Za-z]+$/.exec(name)?.[1]?.trim() || name;
}

function parseCourse(raw: RawCourse): RemoteCourse | null {
  const c = asDict(raw.course);
  const id = num(c?.id);
  if (!c || id === null) return null;
  return {
    id,
    name: cleanCourseName(str(c.name) || `TronClass 課程 ${id}`),
    error: raw.error,
    term: ncueTerm(str(c.course_code) || null),
    homeworks: asList(raw.homeworks).flatMap((hw) => {
      const hid = num(hw.id);
      return hid === null ? [] : [parseHomework(hw, hid)];
    }),
  };
}

/** The current-semester courses and what they hold, read loosely from TronClass JSON. */
export function parseSnapshot(raw: RawSnapshot): RemoteSnapshot {
  return {
    courses: raw.courses
      .map(parseCourse)
      .filter((c): c is RemoteCourse => c !== null),
  };
}

/** Names match when equal after trimming, ignoring case and full/half width. */
const sameName = (s: string): string =>
  s.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();

/**
 * A new 課程's name: TronClass's clean name, with the semester added (`體育 115-2`) when a 課程
 * already has it, numbered if that is taken too.
 */
function newCourseName(rc: RemoteCourse, taken: readonly string[]): string {
  const has = (n: string) => taken.some((t) => sameName(t) === sameName(n));
  if (!has(rc.name)) return rc.name;
  const base = rc.term
    ? `${rc.name} ${rc.term.year}-${rc.term.semester}`
    : rc.name;
  if (!has(base)) return base;
  for (let i = 2; ; i++) if (!has(`${base} (${i})`)) return `${base} (${i})`;
}

/**
 * Plans one check. A TronClass course is its linked 課程, else a new one; a course or 作業 the
 * student deleted is not brought back. A linked 作業 follows TronClass: its title, 截止,
 * description and 補繳, and 已繳交 once TronClass has it (never undone). Pure: `newId` names what
 * is created.
 */
export function planSync(
  remote: RemoteSnapshot,
  data: Readonly<Data>,
  newId: () => string = () => crypto.randomUUID(),
): SyncPlan {
  const { deletedCourses, deletedHomeworks } = data.tronclassSync;
  const plan: SyncPlan = {
    newCourses: [],
    newAssignments: [],
    updates: [],
    pending: [],
    errors: [],
    summary: {
      newCourses: [],
      newAssignments: [],
      updatedAssignments: [],
      submitted: [],
    },
  };
  const names = data.courses.map((c) => c.name);
  for (const rc of remote.courses) {
    if (deletedCourses.includes(rc.id)) continue;
    let course: { id: string; name: string } | undefined = data.courses.find(
      (c) => c.tronclassId === rc.id,
    );
    if (!course) {
      const name = newCourseName(rc, names);
      names.push(name);
      course = { id: newId(), name };
      plan.newCourses.push({ ...course, tronclassId: rc.id });
      plan.summary.newCourses.push(name);
      if (rc.term) plan.pending.push(rc.id);
    }
    if (rc.error !== null) {
      plan.errors.push({ course: course.name, message: rc.error });
      continue;
    }
    for (const hw of rc.homeworks)
      if (!deletedHomeworks.includes(hw.id))
        planHomework(plan, data, course, hw, newId);
  }
  return plan;
}

function planHomework(
  plan: SyncPlan,
  data: Readonly<Data>,
  course: { id: string; name: string },
  hw: RemoteHomework,
  newId: () => string,
): void {
  const item = (title: string): TronClassCheckItem => ({
    course: course.name,
    title,
  });
  const existing = data.assignments.find((a) => a.tronclassId === hw.id);
  if (!existing) {
    const added: NewAssignment = {
      id: newId(),
      courseId: course.id,
      tronclassId: hw.id,
      title: hw.title || "未命名作業",
      due: hw.due,
      description: hw.description,
      status: hw.submitted ? "已繳交" : "未完成",
      ...(hw.makeUpUntil && { makeUpUntil: hw.makeUpUntil }),
    };
    plan.newAssignments.push(added);
    plan.summary.newAssignments.push(item(added.title));
    return;
  }
  const patch: Patch = {};
  const title = hw.title || existing.title;
  if (title !== existing.title) patch.title = title;
  if (hw.due !== existing.due) patch.due = hw.due;
  if (hw.description !== existing.description)
    patch.description = hw.description;
  const changed = Object.keys(patch).length > 0;
  if ((existing.makeUpUntil ?? null) !== hw.makeUpUntil)
    patch.makeUpUntil = hw.makeUpUntil ?? undefined;
  if (hw.submitted && existing.status !== "已繳交") patch.status = "已繳交";
  if (Object.keys(patch).length === 0) return;
  plan.updates.push({ id: existing.id, patch });
  if (changed) plan.summary.updatedAssignments.push(item(title));
  if (patch.status) plan.summary.submitted.push(item(title));
}

/** Whether applying the plan changes the data (one undo entry) at all. */
export function changesData(plan: SyncPlan): boolean {
  return (
    plan.newCourses.length > 0 ||
    plan.newAssignments.length > 0 ||
    plan.updates.length > 0 ||
    plan.pending.length > 0
  );
}

/** Whether a 課程 has class times: a weekly 行程 of its own, not a 作業 step's. */
export const hasClasses = (data: Readonly<Data>, courseId: string): boolean =>
  data.events.some(
    (e) =>
      e.courseId === courseId && e.assignmentId === null && e.repeat !== null,
  );

/** A 課程's weekly class 行程 for the meetings found, within the semester. */
export function classEvents(
  course: { id: string; name: string },
  term: ClassTerm,
  meetings: readonly Meeting[],
  newId: () => string = () => crypto.randomUUID(),
): CalendarEvent[] {
  return meetings.map((m) => ({
    id: newId(),
    title: course.name,
    notes: m.room ? `教室：${m.room}` : "",
    date: firstOn(term.start, m.weekday),
    start: m.start,
    end: m.end,
    repeat: { until: term.end, skip: [] },
    courseId: course.id,
    assignmentId: null,
  }));
}

/** The result as text for the AI. */
export function formatCheckResult(r: TronClassCheckResult): string {
  const items = (list: TronClassCheckItem[]) =>
    list.map((x) => `${x.course}：${x.title}`).join("、");
  const lines = [
    r.newCourses.length ? `新增課程：${r.newCourses.join("、")}` : "",
    r.newAssignments.length ? `新增作業：${items(r.newAssignments)}` : "",
    r.updatedAssignments.length
      ? `更新作業：${items(r.updatedAssignments)}`
      : "",
    r.submitted.length ? `標為已繳交：${items(r.submitted)}` : "",
    r.scheduledCourses.length
      ? `排進日曆：${r.scheduledCourses.join("、")}`
      : "",
    ...r.errors.map((e) => `無法讀取 ${e.course}：${e.message}`),
  ].filter(Boolean);
  return lines.length
    ? `TronClass 同步完成。\n${lines.join("\n")}`
    : "TronClass 同步完成，沒有新的課程或作業。";
}
