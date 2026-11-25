import { defaultData } from "./defaults";
import { migrate } from "./migrate";

/** What version 1 saved: the old default model, and every other field as now. */
function v1(provider: string, model: string): unknown {
  const d = defaultData();
  return {
    ...d,
    version: 1,
    settings: { ...d.settings, ai: { ...d.settings.ai, provider, model } },
  };
}

test("new data starts on the automatic model", () => {
  expect(defaultData()).toMatchObject({
    version: 4,
    settings: { ai: { provider: "google", model: "auto" } },
  });
});

test("version 1 data on Google's old default model moves to auto", () => {
  const data = migrate(v1("google", "gemini-4-hydrogen"));
  expect(data?.version).toBe(4);
  expect(data?.settings.ai.model).toBe("auto");
});

test("version 1 data with any other model keeps it", () => {
  expect(
    migrate(v1("google", "gemini-3.5-flash-lite"))?.settings.ai.model,
  ).toBe("gemini-3.5-flash-lite");
  expect(
    migrate(v1("anthropic", "gemini-4-hydrogen"))?.settings.ai,
  ).toMatchObject({
    provider: "anthropic",
    model: "gemini-4-hydrogen",
  });
});

test("version 2 data is not migrated again: a hand-picked hydrogen stays", () => {
  const d = defaultData();
  d.settings.ai.model = "gemini-4-hydrogen";
  expect(migrate(d)?.settings.ai.model).toBe("gemini-4-hydrogen");
});

test("version 2 data moves to 3 unchanged: no course or 作業 is linked to TronClass yet", () => {
  const d = { ...defaultData(), version: 2 };
  d.courses.push({
    id: "c1",
    name: "微積分",
    color: "#4f7cff",
    folder: "微積分",
  });
  const data = migrate(d);
  expect(data?.version).toBe(4);
  expect(data?.courses[0]).toEqual(d.courses[0]);
});

test("version 3 data moves to 4 with an empty TronClass sync record", () => {
  const d = defaultData();
  d.courses.push({
    id: "c1",
    name: "微積分",
    color: "#4f7cff",
    folder: "微積分",
    tronclassId: 101,
  });
  const v3: Record<string, unknown> = { ...d, version: 3 };
  delete v3.tronclassSync;
  expect(migrate(v3)).toEqual(d);
});

test("version 4 data with the old list of TronClass courses ever linked loads without it", () => {
  const d = defaultData();
  const old = { ...d, tronclassSync: { ...d.tronclassSync, courses: [101] } };
  expect(migrate(old)).toEqual(d);
});
