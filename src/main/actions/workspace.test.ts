import path from "node:path";
import type { Store } from "../store";
import { openTempStore } from "./test-helpers";
import { setWorkspaceRoot } from "./workspace";

let store: Store;
beforeEach(async () => {
  store = await openTempStore();
});

test("setWorkspaceRoot sets the 工作資料夾 and refuses a relative path", async () => {
  const dir = path.resolve("/D/課業");
  await setWorkspaceRoot(store, dir);
  expect(store.data.settings.workspaceRoot).toBe(dir);
  await expect(setWorkspaceRoot(store, "relative")).rejects.toThrow("輸入有誤");
});
