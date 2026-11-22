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
