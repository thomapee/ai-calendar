import type {
  Assignment,
  CalendarEvent,
  Course,
  Data,
  TronClassSync,
} from "../../shared/types";
import { defaultData } from "../store";
import { NCUE_TRONCLASS, ncueTerm } from "./ncue";
import {
  cleanCourseName,
  emptyBook,
  parseCourseFiles,
  parseSnapshot,
  planSync,
  type NewAssignment,
  type RemoteCourse,
  type RemoteHomework,
  type RemoteSnapshot,
} from "./sync";

let n = 0;
const newId = () => `new-${++n}`;

function data(
  courses: Course[],
  assignments: Assignment[] = [],
  tronclassSync: Partial<TronClassSync> = {},
): Data {
  const d = defaultData();
  return {
    ...d,
    courses,
    assignments,
    tronclassSync: { ...d.tronclassSync, ...tronclassSync },
  };
}

const course = (id: string, name: string, tronclassId?: number): Course => ({
  id,
  name,
  color: "#4f7cff",
  folder: name,
  ...(tronclassId ? { tronclassId } : {}),
});

const hw = (
  id: number,
  over: Partial<RemoteHomework> = {},
): RemoteHomework => ({
  id,
  title: `HW ${id}`,
  due: "2026-12-01T23:59",
  description: "寫第一章",
  submitted: false,
  makeUpUntil: null,
  ...over,
});

const remoteCourse = (
  id: number,
  name: string,
  over: Partial<RemoteCourse> = {},
): RemoteCourse => ({
  id,
  name,
  rawName: name,
  error: null,
  homeworks: [],
  bulletins: [],
  term: null,
  meetings: null,
  ...over,
});

const snapshot = (courses: RemoteCourse[]): RemoteSnapshot => ({
  courses,
  alerts: [],
  alertsError: null,
});

beforeEach(() => {
  n = 0;
});

test("courses: a linked one stays, an unlinked one with the same name is linked, else a new one, also when deleted here; one made again is scheduled again", () => {
  const local = data(
    [
      course("c1", "資料結構", 101),
      course("c2", " ＣＡＬＣＵＬＵＳ "),
      course("c3", "體育"),
    ],
    [],
    { scheduled: [101, 104] },
  );
  const plan = planSync(
    snapshot([
      remoteCourse(101, "資料結構（甲班）"),
      remoteCourse(102, "calculus"),
      remoteCourse(103, "線性代數"),
      remoteCourse(104, "已刪除的課"),
    ]),
    local,
    emptyBook(),
    newId,
  );
  expect(plan.links).toEqual([{ courseId: "c2", tronclassId: 102 }]);
  expect(plan.newCourses).toEqual([
    { id: "new-1", name: "線性代數", tronclassId: 103 },
    { id: "new-2", name: "已刪除的課", tronclassId: 104 },
  ]);
  expect(plan.summary.linkedCourses).toEqual([" ＣＡＬＣＵＬＵＳ "]);
  expect(plan.sync.scheduled).toEqual([101]);
  expect(plan.renames).toEqual([]);
});

test("course names: new 課程 get the clean name and unlinked ones are linked by it; a linked one still named as TronClass shows it is renamed once", () => {
  const raw = (id: number, rawName: string) =>
    remoteCourse(id, cleanCourseName(rawName), { rawName });
  expect(cleanCourseName("1151-國文(一)-00309")).toBe("國文(一)");
  expect(cleanCourseName("國文(一)")).toBe("國文(一)");

  const local = data([
    course("c1", "1151-基礎寫作-41005", 101),
    course("c2", "微積分 "),
  ]);
  const plan = planSync(
    snapshot([
      raw(101, "1151-基礎寫作-41005"),
      raw(102, "1151-微積分-00100"),
      raw(103, "1151-國文(一)-00309"),
      raw(104, "通識講座"),
    ]),
    local,
    emptyBook(),
    newId,
  );
  expect(plan.renames).toEqual([{ courseId: "c1", name: "基礎寫作" }]);
  expect(plan.links).toEqual([{ courseId: "c2", tronclassId: 102 }]);
  expect(plan.newCourses.map((c) => c.name)).toEqual(["國文(一)", "通識講座"]);
});

test("course names: an unlinked 課程 named as TronClass shows it is linked and renamed to the clean name, unless that name is taken", () => {
  const raw = (id: number, rawName: string) =>
    remoteCourse(id, cleanCourseName(rawName), { rawName });
  const plan = planSync(
    snapshot([raw(103, "1151-國文(一)-00309"), raw(105, "1151-英文-00400")]),
    data([
      course("c3", "1151-國文(一)-00309"),
      course("c4", "1151-英文-00400"),
      course("c5", "英文"),
    ]),
    emptyBook(),
    newId,
  );
  expect(plan.links).toEqual([
    { courseId: "c3", tronclassId: 103 },
    { courseId: "c4", tronclassId: 105 },
  ]);
  expect(plan.renames).toEqual([{ courseId: "c3", name: "國文(一)" }]);
  expect(plan.newCourses).toEqual([]);
});

test("作業: new ones are imported; later checks update only fields the student left alone, set 已繳交 once, and import a deleted one again", () => {
  const first = planSync(
    snapshot([remoteCourse(101, "資料結構", { homeworks: [hw(1), hw(2)] })]),
    data([course("c1", "資料結構", 101)]),
    emptyBook(),
    newId,
  );
  expect(first.newAssignments).toEqual([
    {
      id: "new-1",
      courseId: "c1",
      tronclassId: 1,
      title: "HW 1",
      due: "2026-12-01T23:59",
      description: "寫第一章",
      status: "未完成",
    },
    expect.objectContaining({ id: "new-2", tronclassId: 2 }),
  ]);

  // The student renamed HW 1 and marked it 未完成 after a submit; HW 2 was deleted.
  const local: Assignment = {
    ...first.newAssignments[0]!,
    title: "我的標題",
    folder: "作業/HW 1",
  };
  const second = planSync(
    snapshot([
      remoteCourse(101, "資料結構", {
        homeworks: [
          hw(1, {
            title: "HW 1（更正）",
            due: "2026-12-08T23:59",
            submitted: true,
          }),
          hw(2),
          hw(3),
        ],
      }),
    ]),
    data([course("c1", "資料結構", 101)], [local], first.sync),
    first.book,
    newId,
  );
  expect(second.updates).toEqual([
    { id: "new-1", patch: { due: "2026-12-08T23:59", status: "已繳交" } },
  ]);
  expect(second.newAssignments.map((a) => a.tronclassId)).toEqual([2, 3]);
  expect(second.sync.homeworks["2"]).toMatchObject({ title: "HW 2" });
  expect(second.summary.submitted).toEqual([
    { course: "資料結構", title: "我的標題" },
  ]);

  // The student set it back to 未完成: TronClass still says submitted, but it stays.
  const third = planSync(
    snapshot([
      remoteCourse(101, "資料結構", {
        homeworks: [hw(1, { title: "HW 1（更正）", submitted: true })],
      }),
    ]),
    data([course("c1", "資料結構", 101)], [local], second.sync),
    second.book,
    newId,
  );
  expect(third.updates).toEqual([]);
});

test("notices: the first check shows the 5 latest and marks the rest seen; later checks show only new ones", () => {
  const notice = (key: string, at: number) => ({
    key,
    where: "資料結構",
    title: key,
    time: "",
    at,
    text: "",
  });
  const remote = (keys: string[]) => ({
    ...snapshot([
      remoteCourse(101, "資料結構", {
        bulletins: keys.map((k, i) => notice(k, i)),
      }),
    ]),
    alerts: [notice("alert:1", 100)],
  });
  const local = data([course("c1", "資料結構", 101)]);
  const first = planSync(
    remote(["b:1", "b:2", "b:3", "b:4", "b:5", "b:6"]),
    local,
    emptyBook(),
    newId,
  );
  expect(first.notices.map((x) => x.title)).toEqual([
    "alert:1",
    "b:6",
    "b:5",
    "b:4",
    "b:3",
  ]);
  const later = planSync(
    remote(["b:1", "b:2", "b:3", "b:4", "b:5", "b:6", "b:7"]),
    local,
    first.book,
    newId,
  );
  expect(later.notices.map((x) => x.title)).toEqual(["b:7"]);
});

test("a failed course is reported and left alone; the others still sync", () => {
  const plan = planSync(
    snapshot([
      remoteCourse(101, "資料結構", {
        error: "TronClass 請求失敗（HTTP 500）",
      }),
      remoteCourse(102, "線性代數", { homeworks: [hw(1)] }),
    ]),
    data([course("c1", "資料結構", 101)]),
    emptyBook(),
    newId,
  );
  expect(plan.errors).toEqual([
    { course: "資料結構", message: "TronClass 請求失敗（HTTP 500）" },
  ]);
  expect(plan.newAssignments.map((a) => a.courseId)).toEqual(["new-1"]);
});

test("parseSnapshot reads TronClass JSON loosely: deadline in Taipei time, HTML description, submit status", () => {
  const remote = parseSnapshot({
    baseUrl: "https://eclass.school.edu.tw",
    courses: [
      {
        course: { id: 101, name: " 1151-資料結構-41005 " },
        homeworks: [
          {
            id: 1,
            title: "Lab 1",
            end_time: "2026-12-02T15:59:00Z",
            data: { description: "<p>寫出&amp;證明</p>" },
            submitted: true,
          },
          { id: 2, title: "Lab 2", deadline: "2026-12-09" },
          { id: 3, title: "Lab 3", submitted: false, extra: { x: 1 } },
        ],
        bulletins: [{ id: 4, title: "停課", content: "<b>週三</b>停課" }],
        error: null,
      },
    ],
    alerts: [{ id: 6, title: "新作業", created_at: "2026-11-20T01:00:00Z" }],
    alertsError: null,
  });
  const c = remote.courses[0]!;
  expect([c.name, c.rawName]).toEqual(["資料結構", "1151-資料結構-41005"]);
  expect(c.homeworks).toEqual([
    {
      id: 1,
      title: "Lab 1",
      due: "2026-12-02T23:59",
      description: "寫出&證明",
      submitted: true,
      makeUpUntil: null,
    },
    expect.objectContaining({ id: 2, due: "2026-12-09T23:59" }),
    expect.objectContaining({ id: 3, due: null, submitted: false }),
  ]);
  expect(c.bulletins[0]).toMatchObject({
    key: "bulletin:4",
    where: "資料結構",
    title: "停課",
    text: "週三停課",
  });
  expect(remote.alerts?.[0]).toMatchObject({
    key: "alert:6",
    where: "學校",
    title: "新作業",
    time: "2026-11-20 09:00",
  });
});

const term = ncueTerm(NCUE_TRONCLASS, "115_1_41005")!;
const MON = { weekday: 1, start: "13:10", end: "14:55", room: "13102" };
const FRI = { weekday: 5, start: "10:15", end: "12:00", room: "" };

const event = (over: Partial<CalendarEvent>): CalendarEvent => ({
  id: "e1",
  title: "基礎寫作",
  categoryId: null,
  notes: "",
  date: "2026-09-14",
  start: "13:10",
  end: "14:55",
  repeat: { until: null, skip: [] },
  courseId: "c1",
  assignmentId: null,
  ...over,
});

test("class times: a course with a semester is looked up, then gets weekly 行程 within the semester without its days off, once", () => {
  const local = data([course("c1", "基礎寫作", 101)]);
  const remote = (over: Partial<RemoteCourse>) =>
    snapshot([remoteCourse(101, "1151-基礎寫作-41005", { term, ...over })]);

  const before = planSync(remote({}), local, emptyBook(), newId);
  expect(before.lookups).toEqual([
    { tronclassId: 101, course: "基礎寫作", term },
  ]);
  expect(before.newEvents).toEqual([]);

  const plan = planSync(
    remote({ meetings: [MON, FRI] }),
    local,
    emptyBook(),
    newId,
  );
  const category = local.categories.find((c) => c.name === "課程")!.id;
  expect(plan.lookups).toEqual([]);
  expect(plan.newEvents).toEqual([
    event({
      id: "new-1",
      categoryId: category,
      notes: "教室：13102",
      repeat: { until: "2027-01-15", skip: ["2026-09-28", "2026-10-26"] },
    }),
    event({
      id: "new-2",
      categoryId: category,
      date: "2026-09-18",
      start: "10:15",
      end: "12:00",
      repeat: {
        until: "2027-01-15",
        skip: ["2026-09-25", "2026-10-09", "2026-12-25", "2027-01-01"],
      },
    }),
  ]);
  expect(plan.summary.scheduledCourses).toEqual(["基礎寫作"]);
  expect(plan.sync.scheduled).toEqual([101]);

  // The student deleted those 行程: they are not added again, and nothing is looked up.
  const again = planSync(
    remote({}),
    { ...local, tronclassSync: plan.sync },
    plan.book,
    newId,
  );
  expect(again.lookups).toEqual([]);
  expect(again.newEvents).toEqual([]);
});

test("class times: none found is not recorded, so the next check looks again", () => {
  const local = data([course("c1", "基礎寫作", 101)]);
  const plan = planSync(
    snapshot([remoteCourse(101, "基礎寫作", { term, meetings: [] })]),
    local,
    emptyBook(),
    newId,
  );
  expect(plan.newEvents).toEqual([]);
  expect(plan.sync.scheduled).toEqual([]);
  const next = planSync(
    snapshot([remoteCourse(101, "基礎寫作", { term })]),
    { ...local, tronclassSync: plan.sync },
    plan.book,
    newId,
  );
  expect(next.lookups).toHaveLength(1);
});

test("class times: open-ended weekly 行程 the student entered are bounded to the semester without a lookup; a step's or a one-off 行程 is not a class", () => {
  const local: Data = {
    ...data([course("c1", "基礎寫作", 101), course("c2", "體育", 102)]),
    events: [
      event({ repeat: { until: null, skip: ["2026-10-05"] } }),
      event({ id: "e2", repeat: { until: "2026-12-31", skip: [] } }),
      event({ id: "e3", courseId: "c2", assignmentId: "a1", repeat: null }),
      event({ id: "e4", courseId: "c2", repeat: null }),
    ],
  };
  const plan = planSync(
    snapshot([
      remoteCourse(101, "基礎寫作", { term }),
      remoteCourse(102, "體育", { term }),
    ]),
    local,
    emptyBook(),
    newId,
  );
  expect(plan.eventUpdates).toEqual([
    {
      id: "e1",
      repeat: {
        until: "2027-01-15",
        skip: ["2026-10-05", "2026-09-28", "2026-10-26"],
      },
    },
  ]);
  expect(plan.lookups.map((l) => l.tronclassId)).toEqual([102]);
  expect(plan.summary.scheduledCourses).toEqual(["基礎寫作"]);
  expect(plan.sync.scheduled).toEqual([101]);
});

test("parseCourseFiles reads 教材 from material activities and each homework's attachments", () => {
  const files = parseCourseFiles({
    homeworks: [
      { id: 1, uploads: [{ id: 5, name: "lab.pdf", size: 10 }] },
      { title: "no id" },
    ],
    activities: [
      {
        type: "material",
        uploads: [
          { id: 7, name: "intro.mp4" },
          { id: 8, name: "ch1.pdf", type: "document" },
        ],
      },
      { type: "homework", uploads: [{ id: 9, name: "x.pdf" }] },
    ],
  });
  expect(files.materials.map((u) => [u.id, u.media])).toEqual([
    [7, true],
    [8, false],
  ]);
  expect([...files.homeworks]).toEqual([
    [
      1,
      [{ id: 5, isReference: false, name: "lab.pdf", size: 10, media: false }],
    ],
  ]);
});

test("補繳: TronClass's make-up time comes in with a new 作業 and follows it afterwards", () => {
  const parsed = parseSnapshot({
    baseUrl: "https://eclass.school.edu.tw",
    courses: [
      {
        course: { id: 101, name: "人工智慧" },
        homeworks: [
          {
            id: 8,
            title: "CHAPTER 08",
            end_time: "2026-11-20T15:59:00Z",
            deadline: "2026-11-27T15:59:00Z",
            can_make_up_homework: true,
            make_up_closed_time: "2026-11-27T15:59:00Z",
          },
          {
            id: 9,
            title: "CHAPTER 09",
            end_time: "2026-11-20T15:59:00Z",
            can_make_up_homework: false,
            make_up_closed_time: null,
          },
        ],
        bulletins: [],
        error: null,
      },
    ],
    alerts: [],
    alertsError: null,
  });
  expect(
    parsed.courses[0]!.homeworks.map((h) => [h.due, h.makeUpUntil]),
  ).toEqual([
    ["2026-11-20T23:59", "2026-11-27T23:59"],
    ["2026-11-20T23:59", null],
  ]);

  const first = planSync(
    snapshot([
      remoteCourse(101, "人工智慧", {
        homeworks: [hw(8, { makeUpUntil: "2026-11-27T23:59" }), hw(9)],
      }),
    ]),
    data([course("c1", "人工智慧", 101)]),
    emptyBook(),
    newId,
  );
  expect(first.newAssignments.map((a) => a.makeUpUntil)).toEqual([
    "2026-11-27T23:59",
    undefined,
  ]);

  const d = data([course("c1", "人工智慧", 101)]);
  d.assignments = [
    {
      ...assignmentOf(first.newAssignments[0]!),
      makeUpUntil: "2026-11-27T23:59",
    },
    assignmentOf(first.newAssignments[1]!),
  ];
  d.tronclassSync = first.sync;
  const later = planSync(
    snapshot([
      remoteCourse(101, "人工智慧", {
        homeworks: [hw(8), hw(9, { makeUpUntil: "2026-12-01T23:59" })],
      }),
    ]),
    d,
    emptyBook(),
    newId,
  );
  expect(later.updates.map((u) => u.patch)).toEqual([
    { makeUpUntil: undefined },
    { makeUpUntil: "2026-12-01T23:59" },
  ]);
  expect(later.summary.updatedAssignments).toEqual([]);
});

function assignmentOf(a: NewAssignment): Assignment {
  return { ...a, folder: a.title };
}
