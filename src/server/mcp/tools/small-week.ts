import type { G0Seed } from "../g0-seed";

/** Test support: a small planner (one course, one week of rhythm) in the G0 seed shape. */
export const SMALL_NOW = Date.parse("2026-11-12T14:00:00+08:00"); // Thursday
export const SMALL_TZ = "Asia/Taipei";

export const smallWeek: G0Seed = {
  now: "2026-11-12T14:00:00+08:00",
  semester: { start: "2026-09-07", end: "2027-01-10" },
  settings: { studyWindow: { start: "09:00", end: "18:00" } },
  courses: [
    { id: "crs_a", name: "微積分", code: "MATH1101", color: "#e4572e" },
  ],
  classSessions: [
    {
      id: "cs_thu",
      courseId: "crs_a",
      weekday: 4,
      start: "15:10",
      end: "17:00",
      location: "理學院 B101",
    },
    {
      id: "cs_fri",
      courseId: "crs_a",
      weekday: 5,
      start: "10:10",
      end: "12:00",
      location: null,
    },
  ],
  classSkips: [{ sessionId: "cs_thu", date: "2026-11-19" }],
  commitments: [
    {
      id: "cmt_club",
      title: "吉他社社課",
      weekday: 1,
      start: "13:00",
      end: "15:00",
      kind: "club",
    },
  ],
  calendarSources: [
    { id: "src", kind: "ics_file", role: "busy", label: "個人行事曆" },
  ],
  importedEvents: [
    {
      id: "ev_a",
      sourceId: "src",
      uid: "a@cal",
      title: "家族聚餐",
      start: "2026-11-14T10:00:00+08:00",
      end: "2026-11-14T11:00:00+08:00",
      allDay: false,
    },
  ],
  items: [
    {
      id: "itm_a",
      kind: "assignment",
      title: "作業四",
      courseId: "crs_a",
      due: "2026-11-13T23:59:00+08:00",
      notes: "第1章",
      estimateMin: 120,
      status: "open",
      origin: "capture",
    },
    {
      id: "itm_b",
      kind: "exam",
      title: "小考",
      courseId: null,
      due: "2026-11-13T15:00:00+08:00",
      notes: "",
      estimateMin: 90,
      status: "open",
      origin: "manual",
    },
    {
      id: "itm_c",
      kind: "other",
      title: "整理筆記",
      courseId: null,
      due: null,
      notes: "",
      estimateMin: null,
      status: "open",
      origin: "manual",
    },
    {
      id: "itm_d",
      kind: "assignment",
      title: "作業三",
      courseId: "crs_a",
      due: "2026-11-06T23:59:00+08:00",
      notes: "",
      estimateMin: 60,
      status: "done",
      origin: "manual",
    },
  ],
  steps: [
    {
      id: "s1",
      itemId: "itm_a",
      title: "第1至5題",
      minutes: 60,
      order: 1,
      status: "done",
    },
    {
      id: "s2",
      itemId: "itm_a",
      title: "第6至10題",
      minutes: 60,
      order: 2,
      status: "todo",
    },
  ],
  blocks: [
    {
      id: "b1",
      itemId: "itm_a",
      stepId: "s1",
      start: "2026-11-11T19:00:00+08:00",
      end: "2026-11-11T20:00:00+08:00",
      status: "done",
    },
    {
      id: "b2",
      itemId: "itm_a",
      stepId: "s2",
      start: "2026-11-13T09:00:00+08:00",
      end: "2026-11-13T10:00:00+08:00",
      status: "planned",
    },
  ],
};
