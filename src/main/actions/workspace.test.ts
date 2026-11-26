import path from "node:path";
import type { Store } from "../store";
import { openTempStore } from "./test-helpers";
import { setWorkspaceRoot } from "./workspace";

let store: Store;
beforeEach(async () => {
  store = await openTempStore();
});

test("setWorkspaceRoot sets and clears the 工作資料夾", async () => {
  const dir = path.resolve("/D/課業");
  await setWorkspaceRoot(store, dir);
  expect(store.data.settings.workspaceRoot).toBe(dir);
  await setWorkspaceRoot(store, null);
  expect(store.data.settings.workspaceRoot).toBeNull();
  await expect(setWorkspaceRoot(store, "relative")).rejects.toThrow("輸入有誤");
});
