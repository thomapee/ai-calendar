import type { Assignment } from "../../../shared/types";
import { canMakeUp, groupAssignments } from "./groups";

const a = (
  id: string,
  due: string | null,
  status: Assignment["status"] = "未完成",
): Assignment => ({
  id,
  courseId: "c1",
  title: id,
  due,
  description: "",
  status,
  folder: id,
});

test("作業 split into 未繳交, 已過期 and 已繳交, each by 截止 with none last", () => {
  const g = groupAssignments(
    [
      a("none", null),
      a("later", "2026-12-10T23:59"),
      a("soon", "2026-11-27T12:00"),
      a("missed", "2026-11-20T23:59"),
      a("justMissed", "2026-11-27T09:59"),
      a("handedIn", "2026-11-01T23:59", "已繳交"),
      a("handedInLater", "2026-12-01T23:59", "已繳交"),
    ],
    "2026-11-27T10:00",
  );
  const ids = (list: Assignment[]) => list.map((x) => x.id);
  expect(ids(g.todo)).toEqual(["soon", "later", "none"]);
  expect(ids(g.overdue)).toEqual(["missed", "justMissed"]);
  expect(ids(g.done)).toEqual(["handedIn", "handedInLater"]);
});

test("補繳 is open after 截止 until its time, and never once handed in", () => {
  const now = "2026-11-27T10:00";
  const open = {
    ...a("open", "2026-11-20T23:59"),
    makeUpUntil: "2026-11-27T23:59",
  };
  expect(canMakeUp(open, now)).toBe(true);
  expect(canMakeUp(open, "2026-11-28T00:00")).toBe(false);
  expect(canMakeUp({ ...open, status: "已繳交" }, now)).toBe(false);
  expect(canMakeUp(a("none", "2026-11-20T23:59"), now)).toBe(false);
  expect(canMakeUp({ ...open, due: "2026-11-30T23:59" }, now)).toBe(false);
});
