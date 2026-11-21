import os from "node:os";
import path from "node:path";
import { CHANNELS } from "../../shared/api";
import { input, openTempStore } from "../actions/test-helpers";
import { NO_DISK } from "../courses";
import { createFiles } from "../files";
import type { Store } from "../store";
import { createHandlers } from "./handlers";

let store: Store;
let picked: string | null = null;
beforeEach(async () => {
  store = await openTempStore();
});

function make(notice: string | null) {
  const files = createFiles({
    store,
    defaultRoot: path.join(os.tmpdir(), "handlers-root"),
    trashItem: () => Promise.resolve(),
    openPath: () => Promise.resolve(""),
    settled: () => Promise.resolve(),
  });
  return createHandlers(store, notice, files, {
    disk: NO_DISK,
    pickFolder: () => Promise.resolve(picked),
  });
}

test("invalid input is refused with 輸入有誤 and changes nothing", async () => {
  const h = make(null);
  expect(await h.addEvent({ title: 42 } as never)).toEqual({
    ok: false,
    error: "輸入有誤",
  });
  expect(store.data.events).toEqual([]);
});

test("an ActionError comes back as its message", async () => {
  const h = make(null);
  expect(await h.addEvent({ ...input, start: "10:00", end: "09:00" })).toEqual({
    ok: false,
    error: "結束時間要晚於開始時間",
  });
});

test("a success returns its value, and undo returns the label", async () => {
  const h = make(null);
  const added = await h.addEvent(input);
  expect(added.ok).toBe(true);
  expect(await h.undo()).toEqual({ ok: true, value: "新增行程：讀書" });
});

test("getState reports the recovery notice only once", async () => {
  const h = make("資料檔損毀，已另存為 x.json 並重新開始");
  expect((await h.getState()).notice).toBe(
    "資料檔損毀，已另存為 x.json 並重新開始",
  );
  expect((await h.getState()).notice).toBeNull();
});

test("an unexpected error becomes a generic message", async () => {
  const h = make(null);
  vi.spyOn(store, "change").mockRejectedValueOnce(new Error("disk full"));
  vi.spyOn(console, "error").mockImplementation(() => {});
  expect(await h.addEvent(input)).toEqual({
    ok: false,
    error: "發生錯誤，請再試一次",
  });
});

test("course actions run through the handlers", async () => {
  const h = make(null);
  const added = await h.addCourse({ name: "微積分" });
  expect(added.ok).toBe(true);
  expect(h.state().data.courses.map((c) => c.name)).toEqual(["微積分"]);
  expect(await h.addCourse({ name: "" })).toEqual({
    ok: false,
    error: "請輸入課程名稱",
  });
});

test("file errors come back as the student's message", async () => {
  const h = make(null);
  const added = await h.addCourse({ name: "微積分" });
  if (!added.ok) throw new Error("addCourse failed");
  expect(await h.trashFile("教材", added.value, "../x")).toEqual({
    ok: false,
    error: "找不到這個檔案",
  });
});

test("every channel has a handler", () => {
  const h = make(null);
  for (const method of Object.keys(CHANNELS)) {
    if (method === "state") continue;
    expect(typeof (h as Record<string, unknown>)[method]).toBe("function");
  }
});

test("重新指定 picks the folder in the main process and skips a picked 教材 folder", async () => {
  const h = make(null);
  const added = await h.addCourse({ name: "微積分" });
  if (!added.ok) throw new Error("addCourse failed");
  picked = path.resolve("/D/課業/微積分/教材");
  expect(await h.relinkFolder("課程", added.value)).toEqual({
    ok: true,
    value: true,
  });
  expect(h.state().data.courses[0]!.folder).toBe(
    path.resolve("/D/課業/微積分"),
  );
  picked = null;
  expect(await h.relinkFolder("課程", added.value)).toEqual({
    ok: true,
    value: false,
  });
});

test("the 工作資料夾 is chosen in the main process and can be reset", async () => {
  const h = make(null);
  picked = path.resolve("/D/課業");
  expect(await h.chooseWorkspaceRoot()).toEqual({ ok: true, value: true });
  expect(h.state().data.settings.workspaceRoot).toBe(path.resolve("/D/課業"));
  await h.resetWorkspaceRoot();
  expect(h.state().data.settings.workspaceRoot).toBeNull();
});
