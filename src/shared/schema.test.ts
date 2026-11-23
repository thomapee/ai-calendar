import {
  assignmentInputSchema,
  assignmentPatchSchema,
  dateSchema,
  dataSchema,
  eventInputSchema,
} from "./schema";

test("input dates must exist on the calendar", () => {
  expect(dateSchema.safeParse("2024-02-29").success).toBe(true);
  expect(dateSchema.safeParse("2026-02-31").success).toBe(false);
  expect(dateSchema.safeParse("2026-13-01").success).toBe(false);
  expect(
    eventInputSchema.safeParse({
      title: "a",
      categoryId: null,
      notes: "",
      date: "2026-02-31",
      start: "10:00",
      end: "11:00",
      repeat: null,
    }).success,
  ).toBe(false);
});

test("saved data with an impossible date still loads", () => {
  const data = {
    version: 1,
    categories: [],
    events: [
      {
        id: "e",
        title: "t",
        categoryId: null,
        notes: "",
        date: "2026-02-31",
        start: "10:00",
        end: "11:00",
        repeat: { until: "2026-13-01", skip: ["2026-02-30"] },
        courseId: null,
        assignmentId: null,
        stepId: null,
      },
    ],
    courses: [],
    assignments: [],
    settings: {
      weekStartsOn: 1,
      dayStart: "08:00",
      dayEnd: "23:00",
      slotMinutes: 30,
      ai: { provider: "g", model: "m", systemPrompt: null, thinking: "off" },
      workspaceRoot: null,
    },
  };
  expect(dataSchema.safeParse(data).success).toBe(true);
});

test("a 作業 deadline must be a real date and time", () => {
  const ok = (due: string | null) =>
    assignmentInputSchema.safeParse({ title: "a", due }).success;
  expect(ok("2026-11-28T23:59")).toBe(true);
  expect(ok(null)).toBe(true);
  expect(ok("2026-02-31T23:59")).toBe(false);
  expect(ok("2026-11-28T24:00")).toBe(false);
  expect(ok("2026-11-28")).toBe(false);
  expect(
    assignmentPatchSchema.safeParse({ due: "2026-02-31T10:00" }).success,
  ).toBe(false);
});
