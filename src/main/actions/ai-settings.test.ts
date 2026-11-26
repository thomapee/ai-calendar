import { updateAiSettings } from "./ai-settings";
import { openTempStore } from "./test-helpers";

describe("updateAiSettings", () => {
  it("changes only the given fields and can be undone", async () => {
    const store = await openTempStore();
    const before = store.data.settings.ai;
    await updateAiSettings(store, { thinking: "high" });
    expect(store.data.settings.ai).toEqual({ ...before, thinking: "high" });
    await store.undo();
    expect(store.data.settings.ai).toEqual(before);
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
