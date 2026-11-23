import { PALETTE } from "../../shared/palette";
import type { Store } from "../store";
import {
  addCategory,
  addEvent,
  deleteCategory,
  updateCategory,
  updateSettings,
} from "./index";
import { input, openTempStore } from "./test-helpers";

let store: Store;
beforeEach(async () => {
  store = await openTempStore();
});

test("deleteCategory keeps its 行程 with categoryId null", async () => {
  const id = await addCategory(store, { name: "家教" });
  await addEvent(store, { ...input, categoryId: id });
  await deleteCategory(store, id);
  expect(store.data.events[0]!.categoryId).toBeNull();
  expect(store.data.categories.some((c) => c.id === id)).toBe(false);
  expect(await store.undo()).toBe("刪除類別：家教");
});

test("addCategory refuses an empty or duplicate name", async () => {
  await expect(addCategory(store, { name: " " })).rejects.toThrow(
    "請輸入類別名稱",
  );
  await expect(addCategory(store, { name: "打工" })).rejects.toThrow(
    "已有同名類別",
  );
});

test("a new 類別 gets the first palette colour no 類別 uses, cycling when all are used", async () => {
  const used = new Set(store.data.categories.map((c) => c.color));
  const a = await addCategory(store, { name: "家教" });
  const color = store.data.categories.find((c) => c.id === a)!.color;
  expect(used.has(color)).toBe(false);
  for (let i = 0; i < PALETTE.length; i++)
    await addCategory(store, { name: `新${i}` });
  expect(PALETTE).toContain(store.data.categories.at(-1)!.color);
});

test("addCategory and updateCategory ignore a colour key", async () => {
  const id = await addCategory(store, {
    name: "家教",
    color: "#000000",
  } as { name: string });
  const before = store.data.categories.find((c) => c.id === id)!.color;
  expect(before).not.toBe("#000000");
  await updateCategory(store, id, { color: "#000000" } as unknown as {
    name: string;
  });
  expect(store.data.categories.find((c) => c.id === id)!.color).toBe(before);
});

test("updateCategory renames; renaming onto another name is refused", async () => {
  const id = store.data.categories[0]!.id;
  const color = store.data.categories[0]!.color;
  await updateCategory(store, id, { name: "上課" });
  expect(store.data.categories[0]).toMatchObject({ name: "上課", color });
  await expect(updateCategory(store, id, { name: "打工" })).rejects.toThrow(
    "已有同名類別",
  );
});

test("updateSettings refuses dayEnd before dayStart", async () => {
  await expect(
    updateSettings(store, { dayStart: "20:00", dayEnd: "09:00" }),
  ).rejects.toThrow("顯示的結束時間要晚於開始時間");
  await updateSettings(store, { slotMinutes: 15, weekStartsOn: 0 });
  expect(store.data.settings).toMatchObject({
    slotMinutes: 15,
    weekStartsOn: 0,
  });
  expect(await store.undo()).toBe("修改週曆設定");
});
