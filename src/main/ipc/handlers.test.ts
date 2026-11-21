import { input, openTempStore } from "../actions/test-helpers";
import type { Store } from "../store";
import { createHandlers } from "./handlers";

let store: Store;
beforeEach(async () => {
  store = await openTempStore();
});

test("invalid input is refused with 輸入有誤 and changes nothing", async () => {
  const h = createHandlers(store, null);
  expect(await h.addEvent({ title: 42 } as never)).toEqual({
    ok: false,
    error: "輸入有誤",
  });
  expect(store.data.events).toEqual([]);
});

test("an ActionError comes back as its message", async () => {
  const h = createHandlers(store, null);
  expect(await h.addEvent({ ...input, start: "10:00", end: "09:00" })).toEqual({
    ok: false,
    error: "結束時間要晚於開始時間",
  });
});

test("a success returns its value, and undo returns the label", async () => {
  const h = createHandlers(store, null);
  const added = await h.addEvent(input);
  expect(added.ok).toBe(true);
  expect(await h.undo()).toEqual({ ok: true, value: "新增行程：讀書" });
});

test("getState reports the recovery notice only once", async () => {
  const h = createHandlers(store, "資料檔損毀，已另存為 x.json 並重新開始");
  expect((await h.getState()).notice).toBe(
    "資料檔損毀，已另存為 x.json 並重新開始",
  );
  expect((await h.getState()).notice).toBeNull();
});

test("an unexpected error becomes a generic message", async () => {
  const h = createHandlers(store, null);
  vi.spyOn(store, "change").mockRejectedValueOnce(new Error("disk full"));
  vi.spyOn(console, "error").mockImplementation(() => {});
  expect(await h.addEvent(input)).toEqual({
    ok: false,
    error: "發生錯誤，請再試一次",
  });
});
