import { updateAiSettings } from "./ai-settings";
import { addEvent, openTempStore } from "./test-helpers";

describe("updateAiSettings", () => {
  it("changes only the given fields, and undo leaves them", async () => {
    const store = await openTempStore();
    const before = store.data.settings.ai;
    await addEvent(store, {
      title: "打工",
      notes: "",
      date: "2026-03-02",
      start: "09:00",
      end: "10:00",
      repeat: null,
    });
    await updateAiSettings(store, { thinking: "high" });
    expect(store.data.settings.ai).toEqual({ ...before, thinking: "high" });
    expect(await store.undo()).toBe("新增行程：打工");
    expect(store.data.events).toEqual([]);
    expect(store.data.settings.ai.thinking).toBe("high");
  });

  it("accepts null as the default system prompt", async () => {
    const store = await openTempStore();
    await updateAiSettings(store, { systemPrompt: "自訂" });
    await updateAiSettings(store, { systemPrompt: null });
    expect(store.data.settings.ai.systemPrompt).toBeNull();
  });

  it("adds Antigravity's choices to those saved", async () => {
    const store = await openTempStore();
    await updateAiSettings(store, { agy: { thought_level: "xhigh" } });
    await updateAiSettings(store, { agy: { mode: "auto" } });
    expect(store.data.settings.ai.agy).toEqual({
      thought_level: "xhigh",
      mode: "auto",
    });
  });

  it("refuses an unknown thinking level", async () => {
    const store = await openTempStore();
    await expect(
      updateAiSettings(store, { thinking: "max" as never }),
    ).rejects.toThrow("輸入有誤");
  });
});
