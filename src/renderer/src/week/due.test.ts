import { weekDates } from "../../../shared/calendar";
import type { Assignment } from "../../../shared/types";
import { dueMarkers, unfinishedAssignments } from "./due";

const base: Assignment = {
  id: "a",
  courseId: "c",
  title: "期中報告",
  due: "2026-11-28T23:59",
  description: "",
  status: "未完成",
  folder: "作業\\期中報告",
  steps: [],
};

const week = weekDates("2026-11-23");

test("an unfinished 作業 due this week marks its day and time", () => {
  expect(dueMarkers({ assignments: [base] }, week)).toEqual([
    { assignment: base, day: 5, time: "23:59" },
  ]);
});

test("handed-in 作業, ones due another week and ones with no 截止 are left out", () => {
  const assignments: Assignment[] = [
    { ...base, id: "done", status: "已繳交" },
    { ...base, id: "later", due: "2026-12-01T10:00" },
    { ...base, id: "none", due: null },
  ];
  expect(dueMarkers({ assignments }, week)).toEqual([]);
});

test("unfinished 作業 are sorted by 截止, those without one last", () => {
  const assignments: Assignment[] = [
    { ...base, id: "none", due: null },
    { ...base, id: "late", due: "2026-12-05T10:00" },
    { ...base, id: "done", status: "已繳交" },
    { ...base, id: "soon", due: "2026-11-24T09:00" },
  ];
  expect(unfinishedAssignments({ assignments }).map((a) => a.id)).toEqual([
    "soon",
    "late",
    "none",
  ]);
});
