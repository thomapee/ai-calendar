import type { Assignment, Data } from "../../../shared/types";

const NO_DUE = "9999";

/** Orders 作業 by 截止, those without one last. */
export const byDue = (a: Pick<Assignment, "due">, b: Pick<Assignment, "due">) =>
  (a.due ?? NO_DUE).localeCompare(b.due ?? NO_DUE);

/** 作業 still to do, by 截止; those without one last. */
export function unfinishedAssignments(
  data: Pick<Data, "assignments">,
): Assignment[] {
  return data.assignments.filter((a) => a.status === "未完成").sort(byDue);
}

/** Where each unfinished 作業 due in the week shows: its day column and time. */
export function dueMarkers(
  data: Pick<Data, "assignments">,
  weekDates: string[],
): { assignment: Assignment; day: number; time: string }[] {
  const out: { assignment: Assignment; day: number; time: string }[] = [];
  for (const assignment of unfinishedAssignments(data)) {
    if (!assignment.due) continue;
    const [date, time] = assignment.due.split("T") as [string, string];
    const day = weekDates.indexOf(date);
    if (day !== -1) out.push({ assignment, day, time });
  }
  return out;
}
