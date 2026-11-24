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
    version: 2,
    settings: { ai: { provider: "google", model: "auto" } },
  });
});

test("version 1 data on Google's old default model moves to auto", () => {
  const data = migrate(v1("google", "gemini-4-hydrogen"));
  expect(data?.version).toBe(2);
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
