import type {
  Assignment,
  Course,
  Data,
  TronClassSync,
} from "../../shared/types";
import { defaultData } from "../store";
import { ncueTerm } from "./ncue";
import {
  classEvents,
  cleanCourseName,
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
  error: null,
  homeworks: [],
  term: null,
  ...over,
});

const snapshot = (courses: RemoteCourse[]): RemoteSnapshot => ({ courses });

beforeEach(() => {
  n = 0;
});

test("courses: a linked one stays; any other is a new 課程, with the semester added when a 課程 has its name; one with a semester waits for its class times", () => {
  const term = ncueTerm("115_2_00309")!;
  const plan = planSync(
    snapshot([
      remoteCourse(101, "資料結構"),
      remoteCourse(102, "體育", { term }),
      remoteCourse(103, "線性代數"),
      remoteCourse(104, "國文(一)", { term }),
    ]),
    data([
      course("c1", "資料結構", 101),
      course("c2", "體育"),
      course("c3", "線性代數"),
    ]),
    newId,
  );
  expect(plan.newCourses).toEqual([
    { id: "new-1", name: "體育 115-2", tronclassId: 102 },
    { id: "new-2", name: "線性代數 (2)", tronclassId: 103 },
    { id: "new-3", name: "國文(一)", tronclassId: 104 },
  ]);
  expect(plan.pending).toEqual([102, 104]);
});

test("course names: TronClass's semester code and course number are dropped", () => {
  expect(cleanCourseName("1151-國文(一)-00309")).toBe("國文(一)");
  expect(cleanCourseName("特殊名稱")).toBe("特殊名稱");
});

test("作業: new ones are imported; a linked one follows TronClass, 已繳交 included but never undone", () => {
  const first = planSync(
    snapshot([
      remoteCourse(101, "資料結構", {
        homeworks: [hw(1), hw(2, { submitted: true, title: "" })],
      }),
    ]),
    data([course("c1", "資料結構", 101)]),
    newId,
  );
  expect(first.newAssignments).toEqual([
    expect.objectContaining({
      tronclassId: 1,
      title: "HW 1",
      status: "未完成",
    }),
    expect.objectContaining({
      tronclassId: 2,
      title: "未命名作業",
      status: "已繳交",
    }),
  ]);
  expect(first.summary.newAssignments).toEqual([
    { course: "資料結構", title: "HW 1" },
    { course: "資料結構", title: "未命名作業" },
  ]);

  const local = data(
    [course("c1", "資料結構", 101)],
    [
      { ...assignmentOf(first.newAssignments[0]!), description: "我的筆記" },
      { ...assignmentOf(first.newAssignments[1]!), status: "已繳交" },
    ],
  );
  const later = planSync(
    snapshot([
      remoteCourse(101, "資料結構", {
        homeworks: [
          hw(1, { due: "2026-12-08T23:59", submitted: true }),
          hw(2, { submitted: false, title: "" }),
        ],
      }),
    ]),
    local,
    newId,
  );
  expect(later.updates).toEqual([
    {
      id: "new-1",
      patch: {
        due: "2026-12-08T23:59",
        description: "寫第一章",
        status: "已繳交",
      },
    },
  ]);
  expect(later.summary.updatedAssignments).toEqual([
    { course: "資料結構", title: "HW 1" },
  ]);
  expect(later.summary.submitted).toEqual([
    { course: "資料結構", title: "HW 1" },
  ]);
});

test("a course or 作業 the student deleted is not brought back", () => {
  const plan = planSync(
    snapshot([
      remoteCourse(101, "資料結構", { homeworks: [hw(1), hw(2)] }),
      remoteCourse(102, "線性代數", { homeworks: [hw(3)] }),
    ]),
    data([course("c1", "資料結構", 101)], [], {
      deletedCourses: [102],
      deletedHomeworks: [2],
    }),
    newId,
  );
  expect(plan.newCourses).toEqual([]);
  expect(plan.newAssignments.map((a) => a.tronclassId)).toEqual([1]);
});

test("class times: each meeting is a weekly 行程 from its first day in the semester to the semester's end", () => {
  const term = ncueTerm("115_1_41005")!;
  expect([term.start, term.end]).toEqual(["2026-09-14", "2027-01-17"]);
  const events = classEvents(
    { id: "c1", name: "基礎寫作" },
    term,
    [
      { weekday: 1, start: "13:10", end: "14:55", room: "13102" },
      { weekday: 5, start: "10:15", end: "12:00", room: "" },
    ],
    newId,
  );
  expect(events).toEqual([
    {
      id: "new-1",
      title: "基礎寫作",
      notes: "教室：13102",
      date: "2026-09-14",
      start: "13:10",
      end: "14:55",
      repeat: { until: "2027-01-17", skip: [] },
      courseId: "c1",
      assignmentId: null,
    },
    expect.objectContaining({ date: "2026-09-18", notes: "" }),
  ]);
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
    newId,
  );
  expect(plan.errors).toEqual([
    { course: "資料結構", message: "TronClass 請求失敗（HTTP 500）" },
  ]);
  expect(plan.newAssignments.map((a) => a.courseId)).toEqual(["new-1"]);
});

test("parseSnapshot reads TronClass JSON loosely: deadline in Taipei time, HTML description, submit status", () => {
  const remote = parseSnapshot({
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
        error: null,
      },
    ],
  });
  const c = remote.courses[0]!;
  expect(c.name).toBe("資料結構");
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
    [1, [{ id: 5, name: "lab.pdf", size: 10, media: false }]],
  ]);
});

test("補繳: TronClass's make-up time comes in with a new 作業 and follows it afterwards", () => {
  const parsed = parseSnapshot({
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
        error: null,
      },
    ],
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
  const later = planSync(
    snapshot([
      remoteCourse(101, "人工智慧", {
        homeworks: [hw(8), hw(9, { makeUpUntil: "2026-12-01T23:59" })],
      }),
    ]),
    d,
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
