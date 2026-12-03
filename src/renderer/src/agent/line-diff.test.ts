import { lineDiff } from "./line-diff";

test("unchanged lines stay, changed ones become removed and added", () => {
  expect(lineDiff("a\nb\nc", "a\nB\nc")).toEqual([
    { kind: "same", text: "a" },
    { kind: "removed", text: "b" },
    { kind: "added", text: "B" },
    { kind: "same", text: "c" },
  ]);
});

test("a new file is all added; a deleted text is all removed", () => {
  expect(lineDiff("", "x\ny")).toEqual([
    { kind: "added", text: "x" },
    { kind: "added", text: "y" },
  ]);
  expect(lineDiff("x", "")).toEqual([{ kind: "removed", text: "x" }]);
});

test("a change too large to compare shows as replaced, keeping the lines both share at the ends", () => {
  const before = [
    "頭",
    ...Array.from({ length: 2000 }, (_, i) => `a${i}`),
    "尾",
  ];
  const after = [
    "頭",
    ...Array.from({ length: 2000 }, (_, i) => `b${i}`),
    "尾",
  ];
  const diff = lineDiff(before.join("\n"), after.join("\n"));
  expect(diff[0]).toEqual({ kind: "same", text: "頭" });
  expect(diff.at(-1)).toEqual({ kind: "same", text: "尾" });
  expect(diff.filter((l) => l.kind === "removed")).toHaveLength(2000);
  expect(diff[2001]).toEqual({ kind: "added", text: "b0" });
});
