import type {
  TronClassCheckItem,
  TronClassCheckResult,
  TronClassNotice,
} from "../../shared/tronclass";
import type {
  Assignment,
  CalendarEvent,
  Data,
  Repeat,
  TronClassSync,
  Written,
} from "../../shared/types";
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
import {
  firstOn,
  ncueTerm,
  termRepeat,
  type ClassTerm,
  type Meeting,
} from "./ncue";

/** 登入課程: TronClass JSON → a typed snapshot → a plan of changes, all without IO. */

export type RemoteUpload = {
  id: number;
  isReference: boolean;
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

export type RemoteNotice = {
  /** `alert:<id>` or `bulletin:<id>`. */
  key: string;
  /** The course name, or 學校. */
  where: string;
  title: string;
  time: string;
  /** Milliseconds, for ordering; 0 when unknown. */
  at: number;
  text: string;
};

export type RemoteCourse = {
  id: number;
  /** The name without TronClass's semester and course number (`國文(一)`). */
  name: string;
  /** The name as TronClass shows it (`1151-國文(一)-00309`). */
  rawName: string;
  /** Why the course's homeworks or bulletins could not be read. */
  error: string | null;
  homeworks: RemoteHomework[];
  bulletins: RemoteNotice[];
  /** The school's semester for this course, when its class times can be looked up. */
  term: ClassTerm | null;
  /** Weekly meetings found by that lookup; null when not looked up. */
  meetings: Meeting[] | null;
};

export type RemoteSnapshot = {
  courses: RemoteCourse[];
  /** The school's alert messages; null when they could not be read. */
  alerts: RemoteNotice[] | null;
  alertsError: string | null;
};

/** What the client fetched for one course, as TronClass sent it. */
export type RawCourse = {
  course: unknown;
  homeworks: unknown[];
  bulletins: unknown[];
  error: string | null;
};

export type RawSnapshot = {
  /** The TronClass origin read from. */
  baseUrl: string;
  courses: RawCourse[];
  alerts: unknown[] | null;
  alertsError: string | null;
};

/**
 * The check's own bookkeeping (`tronclass-sync.json`), outside the undo history: what is not app
 * data. What is (作業 written, class times scheduled) is `Data.tronclassSync`.
 */
export type SyncBook = {
  /** Notice keys seen. */
  notices: string[];
  /** Notice sources read at least once (`alerts`, `course:<id>`). */
  sources: string[];
  /** What the 通知 page lists: every notice read so far, newest first, at most `KEPT_NOTICES`. */
  recent: (TronClassNotice & { at: number })[];
};

export const emptyBook = (): SyncBook => ({
  notices: [],
  sources: [],
  recent: [],
});

const KEPT_NOTICES = 200;

type Patch = Partial<
  Pick<Assignment, "title" | "due" | "description" | "status" | "makeUpUntil">
>;

export type NewAssignment = Pick<
  Assignment,
  "id" | "courseId" | "title" | "due" | "description" | "status" | "makeUpUntil"
> & { tronclassId: number };

export type SyncPlan = {
  newCourses: { id: string; name: string; tronclassId: number }[];
  links: { courseId: string; tronclassId: number }[];
  /** Linked 課程 still named as TronClass shows it, renamed to the clean name (folder kept). */
  renames: { courseId: string; name: string }[];
  newAssignments: NewAssignment[];
  updates: { id: string; patch: Patch }[];
  /** Weekly class 行程 to add. */
  newEvents: CalendarEvent[];
  /** Hand-entered class 行程 bounded to the semester. */
  eventUpdates: { id: string; repeat: Repeat }[];
  /** Courses whose class times must be looked up before they can be scheduled. */
  lookups: { tronclassId: number; course: string; term: ClassTerm }[];
  notices: TronClassCheckResult["notices"];
  errors: TronClassCheckResult["errors"];
  summary: Pick<
    TronClassCheckResult,
    | "newCourses"
    | "linkedCourses"
    | "newAssignments"
    | "updatedAssignments"
    | "submitted"
    | "scheduledCourses"
  >;
  /** `Data.tronclassSync` after this check. */
  sync: TronClassSync;
  /** The bookkeeping after this check. */
  book: SyncBook;
};

const DESCRIPTION_MAX = 2000;
const FIRST_NOTICES = 5;
const NOTICE_TEXT_MAX = 200;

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
    isReference: u.referenceId !== null && u.id === u.referenceId,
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

function notice(
  key: string,
  where: string,
  title: string,
  rawTime: unknown,
  body: string,
): RemoteNotice {
  const text = htmlToText(body).replace(/\s+/g, " ").trim();
  const at = Date.parse(str(rawTime));
  return {
    key,
    where,
    title: title || clip(text, 40) || "TronClass 通知",
    time: formatTime(rawTime),
    at: Number.isNaN(at) ? 0 : at,
    text: clip(text, NOTICE_TEXT_MAX),
  };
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
    due: dueOf(hw.end_time ?? hw.deadline),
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

function parseCourse(raw: RawCourse, baseUrl: string): RemoteCourse | null {
  const c = asDict(raw.course);
  const id = num(c?.id);
  if (!c || id === null) return null;
  const rawName = str(c.name) || str(c.display_name) || `TronClass 課程 ${id}`;
  const name = cleanCourseName(rawName);
  return {
    id,
    name,
    rawName,
    error: raw.error,
    term: ncueTerm(baseUrl, str(c.course_code) || null),
    meetings: null,
    homeworks: asList(raw.homeworks).flatMap((hw) => {
      const hid = num(hw.id);
      return hid === null ? [] : [parseHomework(hw, hid)];
    }),
    bulletins: asList(raw.bulletins).flatMap((b) => {
      const bid = num(b.id);
      return bid === null
        ? []
        : [
            notice(
              `bulletin:${bid}`,
              name,
              str(b.title),
              b.created_at ?? b.updated_at,
              str(b.content) || str(b.body),
            ),
          ];
    }),
  };
}

function parseAlert(a: Dict): RemoteNotice | null {
  const id = num(a.id);
  if (id === null) return null;
  const payload = asDict(a.payload) ?? asDict(a.data);
  const pick = (...keys: string[]) =>
    keys.map((k) => str(a[k]) || str(payload?.[k])).find(Boolean) ?? "";
  return notice(
    `alert:${id}`,
    pick("course_name", "course_title") || "學校",
    pick("title", "subject", "activity_title"),
    a.created_at ?? a.send_time ?? a.updated_at,
    pick("content", "body", "message"),
  );
}

/** The current-semester courses and what they hold, read loosely from TronClass JSON. */
export function parseSnapshot(raw: RawSnapshot): RemoteSnapshot {
  return {
    courses: raw.courses
      .map((c) => parseCourse(c, raw.baseUrl))
      .filter((c): c is RemoteCourse => c !== null),
    alerts:
      raw.alerts === null
        ? null
        : asList(raw.alerts)
            .map(parseAlert)
            .filter((x): x is RemoteNotice => x !== null),
    alertsError: raw.alertsError,
  };
}

/** Names match when equal after trimming, ignoring case and full/half width. */
const sameName = (s: string): string =>
  s.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();

/**
 * Plans one check: which courses to link or create, which 作業 to add or update and which
 * notices are new. What TronClass has and this app lacks (a 課程, a 作業) comes back, even if the
 * student deleted it. Pure: `newId` names what is created.
 */
export function planSync(
  remote: RemoteSnapshot,
  data: Readonly<Data>,
  book: SyncBook,
  newId: () => string = () => crypto.randomUUID(),
): SyncPlan {
  const record = data.tronclassSync;
  const plan: SyncPlan = {
    newCourses: [],
    links: [],
    renames: [],
    newAssignments: [],
    updates: [],
    newEvents: [],
    eventUpdates: [],
    lookups: [],
    notices: [],
    errors: [],
    summary: {
      newCourses: [],
      linkedCourses: [],
      newAssignments: [],
      updatedAssignments: [],
      submitted: [],
      scheduledCourses: [],
    },
    sync: {
      homeworks: { ...record.homeworks },
      scheduled: [...record.scheduled],
    },
    book: {
      notices: [...book.notices],
      sources: [...book.sources],
      recent: [...book.recent],
    },
  };
  // 課程: linked, else an unlinked one of the same name, else new.
  const unlinked = data.courses.filter((c) => c.tronclassId === undefined);
  const claimed = new Set<string>();
  const names = data.courses.map((c) => c.name);
  const local = new Map<number, { id: string; name: string }>();
  /**
   * A 課程 still named as TronClass shows it (made by an earlier version or the AI) gets the
   * clean name, once, unless another 課程 has it; its folder stays.
   */
  const keep = (c: { id: string; name: string }, rc: RemoteCourse) => {
    const renamed =
      rc.name !== rc.rawName &&
      sameName(c.name) === sameName(rc.rawName) &&
      !names.includes(rc.name);
    if (!renamed) return local.set(rc.id, c);
    plan.renames.push({ courseId: c.id, name: rc.name });
    names.push(rc.name);
    local.set(rc.id, { id: c.id, name: rc.name });
  };
  for (const rc of remote.courses) {
    const linked = data.courses.find((c) => c.tronclassId === rc.id);
    if (linked) {
      keep(linked, rc);
      continue;
    }
    const match = unlinked.find(
      (c) =>
        !claimed.has(c.id) &&
        (sameName(c.name) === sameName(rc.name) ||
          sameName(c.name) === sameName(rc.rawName)),
    );
    if (match) {
      claimed.add(match.id);
      plan.links.push({ courseId: match.id, tronclassId: rc.id });
      plan.summary.linkedCourses.push(match.name);
      keep(match, rc);
      continue;
    }
    const name = uniqueCourseName(rc.name, names);
    names.push(name);
    const created = { id: newId(), name, tronclassId: rc.id };
    plan.newCourses.push(created);
    plan.summary.newCourses.push(name);
    local.set(rc.id, created);
    // A 課程 made again gets its class times again.
    plan.sync.scheduled = plan.sync.scheduled.filter((x) => x !== rc.id);
  }

  type Shown = TronClassCheckResult["notices"][number] & { at: number };
  const shown: Shown[] = [];
  const fresh: Shown[] = [];
  const seen = new Set(book.notices);
  const sources = new Set(book.sources);
  const read: RemoteNotice[] = [];
  const collect = (source: string, notices: RemoteNotice[]) => {
    read.push(...notices);
    const isNew = !sources.has(source);
    const unseen = notices
      .filter((x) => !seen.has(x.key))
      .sort((a, b) => b.at - a.at);
    for (const x of unseen) {
      seen.add(x.key);
      plan.book.notices.push(x.key);
      const { where, title, time, text, at } = x;
      (isNew ? fresh : shown).push({ where, title, time, text, at });
    }
    if (isNew) {
      sources.add(source);
      plan.book.sources.push(source);
    }
  };

  for (const rc of remote.courses) {
    const course = local.get(rc.id);
    if (!course) continue;
    planClassTimes(plan, data, course, rc, newId);
    if (rc.error !== null) {
      plan.errors.push({ course: course.name, message: rc.error });
      continue;
    }
    for (const hw of rc.homeworks) planHomework(plan, data, course, hw, newId);
    collect(`course:${rc.id}`, rc.bulletins);
  }

  if (remote.alerts !== null) collect("alerts", remote.alerts);
  else if (remote.alertsError !== null)
    plan.errors.push({ course: "學校通知", message: remote.alertsError });

  // Sources read for the first time show only their latest few.
  const byTime = (a: { at: number }, b: { at: number }) => b.at - a.at;
  // The 通知 page: what was read now replaces its earlier copy; what was not read now stays.
  const now = new Map(read.map((x) => [x.key, x]));
  plan.book.recent = [
    ...[...now.values()].map(({ key, where, title, time, text, at }) => ({
      key,
      where,
      title,
      time,
      text,
      at,
    })),
    ...book.recent.filter((x) => !now.has(x.key)),
  ]
    .sort(byTime)
    .slice(0, KEPT_NOTICES);
  fresh.sort(byTime);
  plan.notices = [...shown, ...fresh.slice(0, FIRST_NOTICES)]
    .sort(byTime)
    .map(({ where, title, time, text }) => ({ where, title, time, text }));
  return plan;
}

function uniqueCourseName(name: string, taken: readonly string[]): string {
  if (!taken.includes(name)) return name;
  for (let i = 2; ; i++) {
    const candidate = `${name} (${i})`;
    if (!taken.includes(candidate)) return candidate;
  }
}

/**
 * Weekly class 行程 for a course with a known semester, once: open-ended ones the student entered
 * are bounded to the semester; with none, the looked-up meetings are added (none found: next time).
 */
function planClassTimes(
  plan: SyncPlan,
  data: Readonly<Data>,
  course: { id: string; name: string },
  rc: RemoteCourse,
  newId: () => string,
): void {
  const { term } = rc;
  if (!term || plan.sync.scheduled.includes(rc.id)) return;
  // Class times the student entered: weekly 行程 of the 課程. A 作業 step's 行程 or a one-off
  // (an exam, say) carries the 課程 too, but is not a class.
  const own = data.events.filter(
    (e) =>
      e.courseId === course.id && e.assignmentId === null && e.repeat !== null,
  );
  if (own.length > 0) {
    let bounded = false;
    for (const e of own) {
      if (e.repeat?.until !== null || e.date > term.end) continue;
      plan.eventUpdates.push({
        id: e.id,
        repeat: termRepeat(term, e.date, e.repeat.skip),
      });
      bounded = true;
    }
    if (bounded) plan.summary.scheduledCourses.push(course.name);
    plan.sync.scheduled.push(rc.id);
    return;
  }
  if (rc.meetings === null) {
    plan.lookups.push({ tronclassId: rc.id, course: course.name, term });
    return;
  }
  if (rc.meetings.length === 0) return;
  const categoryId = data.categories.find((c) => c.name === "課程")?.id ?? null;
  for (const m of rc.meetings) {
    const date = firstOn(term.start, m.weekday);
    plan.newEvents.push({
      id: newId(),
      title: course.name,
      categoryId,
      notes: m.room ? `教室：${m.room}` : "",
      date,
      start: m.start,
      end: m.end,
      repeat: termRepeat(term, date),
      courseId: course.id,
      assignmentId: null,
    });
  }
  plan.summary.scheduledCourses.push(course.name);
  plan.sync.scheduled.push(rc.id);
}

const FIELDS = ["title", "due", "description"] as const;

function planHomework(
  plan: SyncPlan,
  data: Readonly<Data>,
  course: { id: string; name: string },
  hw: RemoteHomework,
  newId: () => string,
): void {
  const key = String(hw.id);
  const item = (title: string): TronClassCheckItem => ({
    course: course.name,
    title,
  });
  const existing = data.assignments.find((a) => a.tronclassId === hw.id);
  if (!existing) {
    // New, or deleted here: imported (again), its record written afresh.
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
    plan.sync.homeworks[key] = {
      title: added.title,
      due: added.due,
      description: added.description,
      submitted: hw.submitted,
    };
    return;
  }

  // Without a record (the book was lost), what the 作業 holds now is the baseline.
  const last: Written = {
    ...(plan.sync.homeworks[key] ?? {
      title: existing.title,
      due: existing.due,
      description: existing.description,
      submitted: existing.status === "已繳交",
    }),
  };
  const remote = { ...hw, title: hw.title || last.title };
  const patch: Patch = {};
  for (const f of FIELDS) {
    if (remote[f] !== last[f] && existing[f] === last[f]) {
      Object.assign(patch, { [f]: remote[f] });
      Object.assign(last, { [f]: remote[f] });
    }
  }
  const changed = Object.keys(patch).length > 0;
  // 補繳 is TronClass's alone (the student cannot edit it), so it simply follows.
  if ((existing.makeUpUntil ?? null) !== hw.makeUpUntil)
    patch.makeUpUntil = hw.makeUpUntil ?? undefined;
  if (hw.submitted && !last.submitted) {
    last.submitted = true;
    if (existing.status !== "已繳交") patch.status = "已繳交";
  }
  plan.sync.homeworks[key] = last;
  if (Object.keys(patch).length > 0) {
    plan.updates.push({ id: existing.id, patch });
    const title = patch.title ?? existing.title;
    if (changed) plan.summary.updatedAssignments.push(item(title));
    if (patch.status) plan.summary.submitted.push(item(title));
  }
}

/**
 * Whether applying the plan made on `data` changes it (one undo entry) at all, its
 * `tronclassSync` included.
 */
export function changesData(plan: SyncPlan, data: Readonly<Data>): boolean {
  return (
    JSON.stringify(plan.sync) !== JSON.stringify(data.tronclassSync) ||
    plan.newCourses.length > 0 ||
    plan.links.length > 0 ||
    plan.renames.length > 0 ||
    plan.newAssignments.length > 0 ||
    plan.updates.length > 0 ||
    plan.newEvents.length > 0 ||
    plan.eventUpdates.length > 0
  );
}

/** The result as text for the AI. */
export function formatCheckResult(r: TronClassCheckResult): string {
  const items = (list: TronClassCheckItem[]) =>
    list.map((x) => `${x.course}：${x.title}`).join("、");
  const lines = [
    r.newCourses.length ? `新增課程：${r.newCourses.join("、")}` : "",
    r.linkedCourses.length
      ? `連結到 TronClass 的課程：${r.linkedCourses.join("、")}`
      : "",
    r.newAssignments.length ? `新增作業：${items(r.newAssignments)}` : "",
    r.updatedAssignments.length
      ? `更新作業：${items(r.updatedAssignments)}`
      : "",
    r.submitted.length ? `標為已繳交：${items(r.submitted)}` : "",
    r.scheduledCourses.length
      ? `排進日曆：${r.scheduledCourses.join("、")}`
      : "",
    ...(r.notices.length
      ? [
          `新通知（${r.notices.length} 則）：`,
          ...r.notices.map(
            (x) =>
              `- [${x.where}] ${x.title}${x.time ? `（${x.time}）` : ""}${x.text ? `：${x.text}` : ""}`,
          ),
        ]
      : []),
    ...r.errors.map((e) => `無法讀取 ${e.course}：${e.message}`),
  ].filter(Boolean);
  return lines.length
    ? `TronClass 同步完成。\n${lines.join("\n")}`
    : "TronClass 同步完成，沒有新的課程、作業或通知。";
}
