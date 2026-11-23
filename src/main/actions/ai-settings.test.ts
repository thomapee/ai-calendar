import { updateAiSettings } from "./ai-settings";
import { openTempStore } from "./test-helpers";

describe("updateAiSettings", () => {
  it("changes only the given fields and can be undone", async () => {
    const store = await openTempStore();
    const before = store.data.settings.ai;
    await updateAiSettings(store, { model: "gemini-4-neon" });
    expect(store.data.settings.ai).toEqual({
      ...before,
      model: "gemini-4-neon",
    });
    await store.undo();
    expect(store.data.settings.ai).toEqual(before);
  });

  it("refuses a provider that is not one of the four", async () => {
    const store = await openTempStore();
    await expect(updateAiSettings(store, { provider: "nope" })).rejects.toThrow(
      "輸入有誤",
    );
  });

  it("accepts null as the default system prompt", async () => {
    const store = await openTempStore();
    await updateAiSettings(store, { systemPrompt: "自訂" });
    await updateAiSettings(store, { systemPrompt: null });
    expect(store.data.settings.ai.systemPrompt).toBeNull();
  });

  it("refuses an unknown thinking level", async () => {
    const store = await openTempStore();
    await expect(
      updateAiSettings(store, { thinking: "max" as never }),
    ).rejects.toThrow("輸入有誤");
  });
});
