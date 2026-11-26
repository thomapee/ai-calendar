import type { Assignment } from "../../../shared/types";
import { byDue } from "../week";

export type AssignmentGroups = {
  /** Not handed in and still open (or without a 截止). */
  todo: Assignment[];
  /** Not handed in, and the 截止 has passed (some still open for 補繳). */
  overdue: Assignment[];
  done: Assignment[];
};

/** Whether TronClass still takes this 作業 after its 截止 (補繳) at `now`. */
export const canMakeUp = (a: Assignment, now: string): boolean =>
  a.status !== "已繳交" &&
  a.due !== null &&
  a.due < now &&
  a.makeUpUntil !== undefined &&
  a.makeUpUntil >= now;

/** A course's 作業 by where they stand at `now` (`YYYY-MM-DDTHH:MM`), each by 截止. */
export function groupAssignments(
  assignments: readonly Assignment[],
  now: string,
): AssignmentGroups {
  const groups: AssignmentGroups = { todo: [], overdue: [], done: [] };
  for (const a of [...assignments].sort(byDue)) {
    if (a.status === "已繳交") groups.done.push(a);
    else if (a.due !== null && a.due < now) groups.overdue.push(a);
    else groups.todo.push(a);
  }
  return groups;
}
