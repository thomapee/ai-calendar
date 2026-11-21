import { moveRange, rangeFromDrag, resizeEnd, slotAt } from "./drag";

const m = {
  dayStart: "08:00",
  dayEnd: "23:00",
  pxPerMin: 1,
  slotMinutes: 30,
} as const;

test("rangeFromDrag snaps, orders and clamps", () => {
  expect(rangeFromDrag(370, 250, m)).toEqual({ start: "12:00", end: "14:30" }); // upward drag
  expect(rangeFromDrag(-50, 10, m)).toEqual({ start: "08:00", end: "08:30" });
  expect(rangeFromDrag(880, 2000, m)).toEqual({ start: "22:30", end: "23:00" });
  expect(rangeFromDrag(100, 101, m)).toEqual({ start: "09:30", end: "10:00" }); // a click is one slot
});

test("moveRange shifts by whole slots and keeps the length inside the day", () => {
  expect(moveRange("14:00", "16:00", 50, m)).toEqual({
    start: "15:00",
    end: "17:00",
  });
  expect(moveRange("14:00", "16:00", 10, m)).toEqual({
    start: "14:00",
    end: "16:00",
  });
  expect(moveRange("14:00", "16:00", -1000, m)).toEqual({
    start: "08:00",
    end: "10:00",
  });
  expect(moveRange("21:00", "22:30", 500, m)).toEqual({
    start: "21:30",
    end: "23:00",
  });
});

test("resizeEnd snaps and never goes below one slot or past the day", () => {
  expect(resizeEnd("14:00", "16:00", 40, m)).toEqual("16:30");
  expect(resizeEnd("14:00", "16:00", -500, m)).toEqual("14:30");
  expect(resizeEnd("14:00", "16:00", 900, m)).toEqual("23:00");
});

test("moveRange keeps a partly hidden block unchanged when only the day changes", () => {
  expect(moveRange("07:00", "09:00", 5, m)).toEqual({
    start: "07:00",
    end: "09:00",
  });
  expect(moveRange("07:00", "09:00", 60, m)).toEqual({
    start: "08:00",
    end: "10:00",
  });
});

test("slotAt snaps a y position down to the slot it falls in", () => {
  const m = {
    dayStart: "08:00",
    dayEnd: "23:00",
    pxPerMin: 1.2,
    slotMinutes: 30,
  };
  expect(slotAt(m, 1.2 * 75)).toBe("09:00");
  expect(slotAt(m, -40)).toBe("08:00");
  expect(slotAt(m, 1.2 * 2000)).toBe("22:30");
});

test("a grid ending at 23:59 still snaps the last row to whole slots", () => {
  const m = {
    dayStart: "08:00",
    dayEnd: "23:59",
    pxPerMin: 1.2,
    slotMinutes: 30,
  };
  expect(slotAt(m, 1.2 * (15 * 60 + 40))).toBe("23:30");
  expect(rangeFromDrag(1.2 * (15 * 60 + 35), 1.2 * (15 * 60 + 40), m)).toEqual({
    start: "23:30",
    end: "23:59",
  });
});
