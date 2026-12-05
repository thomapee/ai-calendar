import { changedFields } from "./scope";

test("an edit sends only the fields the student changed", () => {
  const before = {
    title: "統計學",
    notes: "",
    date: "2026-11-17",
    start: "10:00",
    end: "12:00",
    repeat: { until: null },
  };
  expect(changedFields(before, { ...before })).toEqual({});
  expect(
    changedFields(before, {
      ...before,
      title: "統計學（調課）",
      repeat: { until: "2027-01-10" },
    }),
  ).toEqual({ title: "統計學（調課）", repeat: { until: "2027-01-10" } });
});
