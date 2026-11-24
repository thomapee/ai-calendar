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
import type { IpcMain, IpcMainInvokeEvent } from "electron";
import { createHandlers, registerHandlers, type HandlerDeps } from "./handlers";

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
    tronclass,
    checkTronClass: () => Promise.reject(new Error("unused")),
    submitToTronClass: () => Promise.reject(new Error("unused")),
    version: "1.2.3",
  });
}

let tcSaved: { baseUrl: string; username: string } | null = null;
const tronclass: HandlerDeps["tronclass"] = {
  status: () =>
    Promise.resolve({
      configured: tcSaved !== null,
      baseUrl: tcSaved?.baseUrl ?? "",
      username: tcSaved?.username ?? "",
      canStore: true,
      loggedIn: tcSaved !== null,
      userName: tcSaved ? "林小明" : null,
    }),
  saveAccount: (input) => {
    tcSaved = { baseUrl: input.baseUrl, username: input.username };
    return tronclass.status();
  },
  login: () => tronclass.status(),
  clearAccount: () => {
    tcSaved = null;
    return Promise.resolve();
  },
};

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
  send: (text, ctx, files = []) =>
    Promise.resolve(
      void sent.push(
        files.length > 0 ? [text, ctx, files] : ctx ? [text, ctx] : text,
      ),
    ),
  edit: (id, text) => Promise.resolve(void sent.push(["edit", id, text])),
  saveAttachment: (bytes, name) =>
    Promise.resolve(`C:/saved/${name}-${bytes.length}`),
  openAttachment: (id, file) =>
    Promise.resolve(void sent.push(["open", id, file])),
  showBranch: () => Promise.resolve(),
  restoreFiles: () => Promise.resolve({ restored: [], skipped: [] }),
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
  tcSaved = null;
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

type Handle = (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown;

test("a call from a frame that is not the app's own is refused", async () => {
  const registered = new Map<string, Handle>();
  const ipcMain = {
    handle: (channel: string, fn: Handle) => registered.set(channel, fn),
  } as unknown as IpcMain;
  const own = { senderFrame: { url: "app://own" } } as IpcMainInvokeEvent;
  const other = {
    senderFrame: { url: "https://evil.example" },
  } as IpcMainInvokeEvent;
  registerHandlers(ipcMain, make(null), (e) => e === own);
  const appVersion = registered.get(INVOKE_CHANNELS.appVersion)!;
  expect(await appVersion(own)).toBe("1.2.3");
  expect(() => appVersion(other)).toThrow("Refused IPC");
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
      { provider: "google", id: "auto", name: "自動（建議）" },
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

  test("a message can carry attachments, and then needs no text", async () => {
    const h = make(null);
    const files = ["C:/a/題目.pdf", "C:/a/截圖.png"];
    expect(await h.agentSend("看", undefined, files)).toEqual({
      ok: true,
      value: undefined,
    });
    expect(await h.agentSend("", undefined, files)).toEqual({
      ok: true,
      value: undefined,
    });
    expect(sent).toEqual([
      ["看", undefined, files],
      ["", undefined, files],
    ]);
  });

  test("attachments must be absolute paths, at most 10, and still need text when alone", async () => {
    const h = make(null);
    const bad = { ok: false, error: "輸入有誤" };
    expect(await h.agentSend("看", undefined, ["題目.pdf"])).toEqual(bad);
    expect(
      await h.agentSend(
        "看",
        undefined,
        Array.from({ length: 11 }, (_, i) => `C:/a/${i}.pdf`),
      ),
    ).toEqual(bad);
    expect(await h.agentSend("", undefined, [])).toEqual(bad);
    expect(sent).toEqual([]);
  });

  test("network (UNC) paths are refused as attachments", async () => {
    const h = make(null);
    const bad = { ok: false, error: "輸入有誤" };
    for (const p of [
      "\\\\server\\share\\a.pdf",
      "\\\\?\\UNC\\server\\share\\a.pdf",
      "//server/share/a.pdf",
    ]) {
      expect(await h.agentSend("看", undefined, [p])).toEqual(bad);
      expect(await h.agentOpenAttachment("e1", p)).toEqual(bad);
    }
    expect(sent).toEqual([]);
  });

  test("an edit may leave the text empty (the agent checks the attachments)", async () => {
    const h = make(null);
    await h.agentEdit("e1", "  ");
    expect(sent).toEqual([["edit", "e1", ""]]);
  });

  test("pasted data is saved and its path returned", async () => {
    const h = make(null);
    expect(await h.agentSaveAttachment(new Uint8Array(3), "image.png")).toEqual(
      { ok: true, value: "C:/saved/image.png-3" },
    );
    const bad = { ok: false, error: "輸入有誤" };
    expect(await h.agentSaveAttachment(new Uint8Array(0), "a.png")).toEqual(
      bad,
    );
    expect(await h.agentSaveAttachment("x" as never, "a.png")).toEqual(bad);
    expect(
      await h.agentSaveAttachment(
        new Uint8Array(50 * 1024 * 1024 + 1),
        "a.png",
      ),
    ).toEqual(bad);
  });

  test("opening an attachment names the message and the path", async () => {
    const h = make(null);
    await h.agentOpenAttachment("e1", "C:/a/題目.pdf");
    expect(sent).toEqual([["open", "e1", "C:/a/題目.pdf"]]);
    expect(await h.agentOpenAttachment("e1", "題目.pdf")).toEqual({
      ok: false,
      error: "輸入有誤",
    });
  });

  test("every key provider is accepted by the schema", () => {
    for (const p of KEY_PROVIDERS)
      expect(providerSchema.safeParse(p.id).success).toBe(true);
  });
});

describe("tronclass", () => {
  test("saves an account, refuses non-https urls, and never returns the password", async () => {
    const h = make(null);
    expect(
      await h.saveTronClassAccount({
        baseUrl: "http://eclass.school.edu.tw",
        username: "u",
        password: "pw",
      }),
    ).toEqual({ ok: false, error: "輸入有誤" });

    const saved = await h.saveTronClassAccount({
      baseUrl: "https://eclass.school.edu.tw",
      username: "B11100001",
      password: "super-secret-password",
    });
    expect(saved.ok).toBe(true);
    expect(JSON.stringify(saved)).not.toContain("super-secret-password");
    expect(saved.ok && saved.value.loggedIn).toBe(true);

    expect(await h.removeTronClassAccount()).toEqual({
      ok: true,
      value: undefined,
    });
    const after = await h.getTronClassStatus();
    expect(after.ok && after.value.configured).toBe(false);
  });
});
