import { DEFAULT_MODEL } from "../../shared/agent";
import { defaultData } from "./defaults";
import { migrate } from "./migrate";

/** Current data written back as version 4: with the AI's provider and model, and no 步驟. */
function asV4(d = defaultData()): Record<string, unknown> {
  return {
    ...d,
    version: 4,
    settings: {
      ...d.settings,
      ai: { ...d.settings.ai, provider: "google", model: "auto" },
    },
    assignments: d.assignments.map((a) => ({ ...a, steps: [] })),
    events: d.events.map((e) => ({ ...e, stepId: null })),
  };
}

test("new data is version 5 on Google's default model, with no provider", () => {
  const d = defaultData();
  expect(d.version).toBe(5);
  expect(d.settings.ai.model).toBe(DEFAULT_MODEL);
  expect(d.settings.ai).not.toHaveProperty("provider");
});

test("version 4 keeps a Google model picked by hand; another provider's or 自動 becomes the default", () => {
  const withAi = (provider: string, model: string) => {
    const v4 = asV4();
    const settings = v4.settings as { ai: Record<string, unknown> };
    settings.ai = { ...settings.ai, provider, model };
    return migrate(v4)?.settings.ai.model;
  };
  expect(withAi("google", "gemini-3.8-flash")).toBe("gemini-3.8-flash");
  expect(withAi("google", "auto")).toBe(DEFAULT_MODEL);
  expect(withAi("anthropic", "claude-x")).toBe(DEFAULT_MODEL);
});

test("version 1 data moves all the way to 5", () => {
  const v1: Record<string, unknown> = { ...asV4(), version: 1 };
  delete v1.tronclassSync;
  expect(migrate(v1)).toEqual(
    defaultData() && { ...defaultData(), ...pick(v1) },
  );
});

/** The parts of the data a migration keeps as they are. */
function pick(raw: Record<string, unknown>) {
  const d = raw as unknown as ReturnType<typeof defaultData>;
  return { categories: d.categories };
}

test("version 2 data moves on unchanged: no course or 作業 is linked to TronClass yet", () => {
  const d = defaultData();
  d.courses.push({
    id: "c1",
    name: "微積分",
    color: "#4f7cff",
    folder: "微積分",
  });
  const v2: Record<string, unknown> = { ...asV4(d), version: 2 };
  delete v2.tronclassSync;
  const data = migrate(v2);
  expect(data?.version).toBe(5);
  expect(data?.courses[0]).toEqual(d.courses[0]);
});

test("version 3 data gets an empty TronClass sync record", () => {
  const d = defaultData();
  const v3: Record<string, unknown> = { ...asV4(d), version: 3 };
  delete v3.tronclassSync;
  expect(migrate(v3)).toEqual(d);
});

test("version 4 data loses the provider, the model, 步驟 and the 行程 step links", () => {
  const d = defaultData();
  d.courses.push({
    id: "c1",
    name: "微積分",
    color: "#4f7cff",
    folder: "微積分",
  });
  d.assignments.push({
    id: "a1",
    courseId: "c1",
    title: "作業一",
    due: null,
    description: "",
    status: "未完成",
    folder: "作業\作業一",
  });
  d.events.push({
    id: "e1",
    title: "作業一：讀第一章",
    categoryId: null,
    notes: "",
    date: "2026-11-26",
    start: "10:00",
    end: "11:00",
    repeat: null,
    courseId: "c1",
    assignmentId: "a1",
  });
  const v4 = asV4(d);
  (v4.assignments as Record<string, unknown>[])[0]!.steps = [
    { id: "s1", title: "讀第一章", minutes: 60, done: false },
  ];
  (v4.events as Record<string, unknown>[])[0]!.stepId = "s1";
  expect(migrate(v4)).toEqual(d);
});

test("version 4 data with the old list of TronClass courses ever linked loads without it", () => {
  const d = defaultData();
  const old = asV4(d);
  old.tronclassSync = { ...d.tronclassSync, courses: [101] };
  expect(migrate(old)).toEqual(d);
});

test("data from a newer app is refused", () => {
  expect(migrate({ ...defaultData(), version: 6 })).toBeNull();
});
