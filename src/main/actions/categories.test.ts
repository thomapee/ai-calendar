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
  const id = await addCategory(store, { name: "家教", color: "#ff0000" });
  await addEvent(store, { ...input, categoryId: id });
  await deleteCategory(store, id);
  expect(store.data.events[0]!.categoryId).toBeNull();
  expect(store.data.categories.some((c) => c.id === id)).toBe(false);
  expect(await store.undo()).toBe("刪除類別：家教");
});

test("addCategory refuses an empty or duplicate name and a bad color", async () => {
  await expect(
    addCategory(store, { name: " ", color: "#ff0000" }),
  ).rejects.toThrow("請輸入類別名稱");
  await expect(
    addCategory(store, { name: "打工", color: "#ff0000" }),
  ).rejects.toThrow("已有同名類別");
  await expect(
    addCategory(store, { name: "家教", color: "red" }),
  ).rejects.toThrow("輸入有誤");
});

test("updateCategory renames and recolors; renaming onto another name is refused", async () => {
  const id = store.data.categories[0]!.id;
  await updateCategory(store, id, { name: "上課", color: "#000000" });
  expect(store.data.categories[0]).toMatchObject({
    name: "上課",
    color: "#000000",
  });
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
