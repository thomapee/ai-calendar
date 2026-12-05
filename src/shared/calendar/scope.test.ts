import { patchForScope } from "./scope";

const series = {
  date: "2026-09-08",
  occurrenceDate: "2026-11-17",
  repeat: { until: null, skip: [] },
};

test("全部 on a repeat shifts the date to the series' first date", () => {
  expect(
    patchForScope(
      series,
      { date: "2026-11-18", start: "11:00" },
      { mode: "all" },
    ),
  ).toEqual({ date: "2026-09-09", start: "11:00" });
});

test("turning the repeat off with 全部 keeps the 行程 on the shown date", () => {
  expect(
    patchForScope(
      series,
      { date: "2026-11-17", repeat: null },
      { mode: "all" },
    ),
  ).toEqual({ date: "2026-11-17", repeat: null });
  expect(patchForScope(series, { repeat: null }, { mode: "all" })).toEqual({
    date: "2026-11-17",
    repeat: null,
  });
});

test("只改這次 and one-offs pass the patch through", () => {
  const single = { mode: "single", occurrenceDate: "2026-11-17" } as const;
  expect(patchForScope(series, { date: "2026-11-18" }, single)).toEqual({
    date: "2026-11-18",
  });
  expect(
    patchForScope(
      { ...series, repeat: null },
      { date: "2026-11-18" },
      { mode: "all" },
    ),
  ).toEqual({ date: "2026-11-18" });
});
