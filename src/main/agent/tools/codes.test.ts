import type { Data } from "../../../shared/types";
import { fullId, shortId } from "./codes";

const data = (
  courses: [string, string][],
  assignments: [string, string][] = [],
) =>
  ({
    courses: courses.map(([id, name]) => ({ id, name })),
    assignments: assignments.map(([id, title]) => ({ id, title })),
    events: [],
  }) as unknown as Data;

const A = "16e57334-4ff9-48d6-b544-03841fee09fb";
const B = "16e5a000-0000-4000-8000-000000000000";
const C = "be1a125f-6d90-4a79-9e5b-59869dadb2ff";

test("a short id is four characters, longer only where another id starts the same", () => {
  const d = data([
    [A, "國文"],
    [B, "英文"],
    [C, "統計學"],
  ]);
  expect(shortId(d, A)).toBe("16e57");
  expect(shortId(d, B)).toBe("16e5a");
  expect(shortId(d, C)).toBe("be1a");
});

test("a tool takes the whole id, a start of it, or the name; a lookup also a part of the name", () => {
  const d = data([
    [A, "國文"],
    [C, "統計學"],
  ]);
  expect(fullId(d, C)).toBe(C);
  expect(fullId(d, "be1a")).toBe(C);
  expect(fullId(d, "BE1A125F-6d")).toBe(C);
  expect(fullId(d, "統計學")).toBe(C);
  expect(fullId(d, "統計", undefined, true)).toBe(C);
});

test("a change by a part of a name is refused with the items that hold it", () => {
  const d = data([
    [A, "英文會話"],
    [C, "統計學"],
  ]);
  expect(() => fullId(d, "英文")).toThrow(
    "沒有名稱就是「英文」的項目。名稱含有它的：課程「英文會話」（id: 16e5）。確定是要改的那個，就用它的 id",
  );
});

test("a name is looked for among the kinds the tool works on, the whole name first", () => {
  const d = data(
    [[A, "期末報告"]],
    [
      [B, "期末報告"],
      [C, "期末報告+簡報"],
    ],
  );
  expect(fullId(d, "期末報告", ["course"])).toBe(A);
  expect(fullId(d, "期末報告", ["assignment"])).toBe(B);
  expect(fullId(d, "簡報", ["assignment"], true)).toBe(C);
});

test("several matches are refused with each one's short id; none comes back as given", () => {
  const d = data(
    [],
    [
      [B, "期中報告"],
      [C, "期末報告"],
    ],
  );
  expect(() => fullId(d, "報告", undefined, true)).toThrow(
    "「報告」對到不只一個：作業「期中報告」（id: 16e5）、作業「期末報告」（id: be1a）。請用其中一個的 id",
  );
  expect(fullId(d, "nope")).toBe("nope");
});
