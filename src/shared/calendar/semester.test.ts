import { defaultSemester, semesterOf } from "./semester";

test("a semester starts in the week of 9/14 or 2/22 and lasts 18 weeks", () => {
  expect(defaultSemester(2026, 1)).toEqual({
    start: "2026-09-14",
    end: "2027-01-17",
  });
  expect(defaultSemester(2026, 2)).toEqual({
    start: "2027-02-22",
    end: "2027-06-27",
  });
});

test("a date belongs to the semester it falls in, or the next one in a break", () => {
  expect(semesterOf("2026-11-23").start).toBe("2026-09-14");
  expect(semesterOf("2027-01-05").start).toBe("2026-09-14");
  expect(semesterOf("2027-01-30").start).toBe("2027-02-22");
  expect(semesterOf("2027-03-01").start).toBe("2027-02-22");
  expect(semesterOf("2027-07-15").start).toBe("2027-09-13");
});

test("a semester starts on the Monday of its week", () => {
  // 2027-09-14 is a Tuesday.
  expect(defaultSemester(2027, 1)).toEqual({
    start: "2027-09-13",
    end: "2028-01-16",
  });
});
