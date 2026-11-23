import os from "node:os";
import path from "node:path";
import { INVOKE_CHANNELS } from "../../shared/api";
import { input, openTempStore } from "../actions/test-helpers";
import { NO_DISK } from "../courses";
import { createFiles } from "../files";
import type { Store } from "../store";
import type { Keys, ModelRuntime } from "../agent";
import { KEY_PROVIDERS } from "../agent";
import { providerSchema } from "../../shared/schema";
import { createHandlers, type HandlerDeps } from "./handlers";

let store: Store;
let picked: string | null = null;
let dialogs = 0;
beforeEach(async () => {
  store = await openTempStore();
  dialogs = 0;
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
    pickFolder: () => {
      dialogs++;
      return Promise.resolve(picked);
    },
    agent,
    keys,
    runtime: () => Promise.resolve(runtime),
    canStoreKeys: () => Promise.resolve(true),
    version: "1.2.3",
  });
}

const stored = new Map<string, string>();
const keys: Keys = {
  get: (p) => Promise.resolve(stored.get(p) ?? null),
  set: (p, k) => Promise.resolve(void stored.set(p, k)),
  remove: (p) => Promise.resolve(void stored.delete(p)),
  status: () =>
    Promise.resolve(
      Object.fromEntries([...stored.keys()].map((p) => [p, true])),
    ),
};
const sent: unknown[] = [];
const agent: HandlerDeps["agent"] = {
  view: () => Promise.reject(new Error("unused")),
  conversations: () => Promise.resolve([]),
  newConversation: () => Promise.resolve(),
  open: () => Promise.resolve(),
  send: (text, ctx) =>
    Promise.resolve(void sent.push(ctx ? [text, ctx] : text)),
  edit: () => Promise.resolve(),
  showBranch: () => Promise.resolve(),
  stop: () => Promise.resolve(),
  refresh: () => Promise.resolve(),
};
const runtime = {
  getModel: () => undefined,
  getModels: (provider: string) =>
    provider === "google"
      ? [{ id: "gemini-4-hydrogen", name: "Gemini 4 Hydrogen" }]
      : [],
} as unknown as ModelRuntime;
beforeEach(() => {
  stored.clear();
  sent.length = 0;
});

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

test("appVersion reports the app version", async () => {
  expect(await make(null).appVersion()).toBe("1.2.3");
});

test("every channel has a handler", () => {
  const h = make(null);
  for (const method of Object.keys(INVOKE_CHANNELS)) {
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

test("重新指定 refuses a bad kind or id before opening the dialog", async () => {
  const h = make(null);
  picked = path.resolve("/D/課業/微積分");
  const bad = await h.relinkFolder("教材" as "課程", "x");
  expect(bad.ok).toBe(false);
  expect((await h.relinkFolder("課程", "")).ok).toBe(false);
  expect(dialogs).toBe(0);
});

test("the 工作資料夾 is chosen in the main process and can be reset", async () => {
  const h = make(null);
  picked = path.resolve("/D/課業");
  expect(await h.chooseWorkspaceRoot()).toEqual({ ok: true, value: true });
  expect(h.state().data.settings.workspaceRoot).toBe(path.resolve("/D/課業"));
  await h.resetWorkspaceRoot();
  expect(h.state().data.settings.workspaceRoot).toBeNull();
});

describe("ai", () => {
  test("a key is stored but never returned", async () => {
    const h = make(null);
    expect(await h.setApiKey("google", "AIza-secret")).toEqual({
      ok: true,
      value: undefined,
    });
    const options = await h.getAiOptions();
    expect(JSON.stringify(options)).not.toContain("AIza-secret");
    expect(options.ok && options.value.providers[0]).toEqual({
      id: "google",
      name: "Google Gemini",
      hasKey: true,
    });
    expect(options.ok && options.value.models).toEqual([
      {
        provider: "google",
        id: "gemini-4-hydrogen",
        name: "Gemini 4 Hydrogen",
      },
    ]);
  });

  test("an unknown provider or empty message is refused", async () => {
    const h = make(null);
    expect(await h.setApiKey("evil", "k")).toEqual({
      ok: false,
      error: "輸入有誤",
    });
    expect(await h.agentSend("   ")).toEqual({ ok: false, error: "輸入有誤" });
    expect(sent).toEqual([]);
  });

  test("a message goes to the agent", async () => {
    const h = make(null);
    await h.agentSend("讀教材");
    expect(sent).toEqual(["讀教材"]);
  });

  test("a message carries what the student is looking at", async () => {
    const h = make(null);
    const range = { date: "2026-11-25", start: "14:00", end: "16:00" };
    await h.agentSend("排", { assignmentId: "a1", range });
    expect(sent.at(-1)).toEqual(["排", { assignmentId: "a1", range }]);
    expect(await h.agentSend("排", { evil: 1 } as never)).toEqual({
      ok: false,
      error: "輸入有誤",
    });
    expect(
      await h.agentSend("排", { range: { ...range, date: "11/25" } }),
    ).toEqual({ ok: false, error: "輸入有誤" });
  });

  test("every key provider is accepted by the schema", () => {
    for (const p of KEY_PROVIDERS)
      expect(providerSchema.safeParse(p.id).success).toBe(true);
  });
});
