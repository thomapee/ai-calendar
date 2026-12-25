import os from "node:os";
import path from "node:path";
import { INVOKE_CHANNELS } from "../../shared/api";
import type { AssignmentPatch } from "../../shared/api";
import {
  ActionError,
  addAssignment,
  addCourse,
  deleteCourses,
} from "../actions";
import { input, openTempStore } from "../actions/test-helpers";
import { createFiles } from "../files";
import type { Store } from "../store";
import type { Keys } from "../agent";
import type { IpcMain, IpcMainInvokeEvent } from "electron";
import { createHandlers, registerHandlers, type HandlerDeps } from "./handlers";

let store: Store;
let picked: string | null = null;
beforeEach(async () => {
  store = await openTempStore();
});

let pushed: (string | null)[] = [];
function make(notice: string | null) {
  pushed = [];
  const files = createFiles({
    store,
    defaultRoot: path.join(os.tmpdir(), "handlers-root"),
    openPath: () => Promise.resolve(""),
    reveal: () => {},
    settled: () => Promise.resolve(),
  });
  return createHandlers(store, notice, files, {
    pickFolder: () => {
      return Promise.resolve(picked);
    },
    agent,
    keys,
    canStoreKeys: () => Promise.resolve(true),
    tronclass,
    checkTronClass,
    downloadTronClass: () => Promise.reject(new Error("unused")),
    submitToTronClass: () => Promise.reject(new Error("unused")),
    updater: {
      check: () => Promise.resolve({ current: "1.0.0", latest: null }),
      update: () => Promise.reject(new ActionError("已是最新版")),
    },
    version: "1.0.0",
    clearAllData: () => Promise.resolve(),
    push: (s) => void pushed.push(s.notice),
  });
}

let tcSaved: { username: string } | null = null;
const checkTronClass = vi.fn(() =>
  Promise.resolve({
    newCourses: [],
    newAssignments: [],
    updatedAssignments: [],
    submitted: [],
    scheduledCourses: [],
    errors: [],
  }),
);
const tronclass: HandlerDeps["tronclass"] = {
  status: () =>
    Promise.resolve({
      configured: tcSaved !== null,
      username: tcSaved?.username ?? "",
      canStore: true,
      loggedIn: tcSaved !== null,
    }),
  saveAccount: (input) => {
    tcSaved = { username: input.username };
    return tronclass.status();
  },
  login: () => tronclass.status(),
  clearAccount: () => {
    tcSaved = null;
    return Promise.resolve();
  },
};

let stored: string | null = null;
const keys: Keys = {
  get: () => Promise.resolve(stored),
  set: (k) => Promise.resolve(void (stored = k)),
  remove: () => Promise.resolve(void (stored = null)),
  has: () => Promise.resolve(stored !== null),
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
  restoreFiles: () => Promise.resolve({ restored: [], skipped: [] }),
  stop: () => Promise.resolve(),
  answerSubmit: (id, yes) => void sent.push(["answer", id, yes]),
  answerAgy: (id, optionId) => void sent.push(["agy", id, optionId]),
  installAgy: () => Promise.resolve(),
  signInAgy: () => Promise.resolve(),
  finishSignInAgy: () => Promise.resolve(),
  cancelSignInAgy: () => undefined,
  agyQuota: () => Promise.resolve({ plan: null, groups: [] }),
  refresh: () => Promise.resolve(),
};
beforeEach(() => {
  stored = null;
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

test("the 課程 page can only mark a 作業 handed in", async () => {
  const h = make(null);
  const c = await addCourse(store, { name: "微積分" });
  const a = await addAssignment(store, c, { title: "報告" });
  await h.updateAssignment(a, {
    status: "已繳交",
    title: "改名",
  } as AssignmentPatch);
  expect(store.data.assignments[0]).toMatchObject({
    title: "報告",
    status: "已繳交",
  });
});

test("file errors come back as the student's message", async () => {
  const h = make(null);
  const c = await addCourse(store, { name: "微積分" });
  await deleteCourses(store, [c]);
  expect(await h.listFiles("教材", c)).toEqual({
    ok: false,
    error: "找不到這個課程",
  });
});

test("the answer on the 確認繳交 card reaches the AI only as a yes or a no", async () => {
  const h = make(null);
  sent.length = 0;
  expect(await h.agentAnswerSubmit("r1", true)).toEqual({
    ok: true,
    value: undefined,
  });
  expect(await h.agentAnswerSubmit("r1", "yes" as never)).toMatchObject({
    ok: false,
  });
  expect(sent).toEqual([["answer", "r1", true]]);
});

test("Antigravity's question is answered with an option or turned down", async () => {
  const h = make(null);
  sent.length = 0;
  await h.agentAnswerAgy("q1", "allow");
  await h.agentAnswerAgy("q1", null);
  expect(await h.agentAnswerAgy("q1", 3 as never)).toMatchObject({
    ok: false,
  });
  expect(sent).toEqual([
    ["agy", "q1", "allow"],
    ["agy", "q1", null],
  ]);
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
  const getState = registered.get(INVOKE_CHANNELS.getState)!;
  expect(await getState(own)).toHaveProperty("data");
  expect(() => getState(other)).toThrow("Refused IPC");
});

test("the 工作資料夾 is chosen in the main process", async () => {
  const h = make(null);
  picked = path.resolve("/D/課業");
  expect(await h.chooseWorkspaceRoot()).toEqual({ ok: true, value: true });
  expect(h.state().data.settings.workspaceRoot).toBe(path.resolve("/D/課業"));
});

describe("ai", () => {
  test("a key is stored but never returned", async () => {
    const h = make(null);
    expect(await h.setApiKey("AIza-secret")).toEqual({
      ok: true,
      value: undefined,
    });
    const options = await h.getAiOptions();
    expect(JSON.stringify(options)).not.toContain("AIza-secret");
    expect(options.ok && options.value.hasKey).toBe(true);
  });

  test("only Hydrogen and Neon can be picked", async () => {
    const h = make(null);
    expect(
      await h.updateAiSettings({ model: "gemini-old" as never }),
    ).toMatchObject({ ok: false });
    await h.updateAiSettings({ model: "gemini-4-neon" });
    expect(h.state().data.settings.ai.model).toBe("gemini-4-neon");
  });

  test("an empty message is refused", async () => {
    const h = make(null);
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
    await h.agentSend("排", { assignmentId: "a1" });
    expect(sent.at(-1)).toEqual(["排", { assignmentId: "a1" }]);
    const material = { courseId: "c1", name: "第1章.pdf" };
    await h.agentSend("整理", { material });
    expect(sent.at(-1)).toEqual(["整理", { material }]);
    expect(await h.agentSend("排", { evil: 1 } as never)).toEqual({
      ok: false,
      error: "輸入有誤",
    });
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
});

describe("tronclass", () => {
  test("saves an account, refuses an empty one, and never returns the password", async () => {
    const h = make(null);
    expect(
      await h.saveTronClassAccount({ username: " ", password: "pw" }),
    ).toEqual({ ok: false, error: "輸入有誤" });

    const saved = await h.saveTronClassAccount({
      username: "B11100001",
      password: "super-secret-password",
    });
    expect(saved.ok).toBe(true);
    expect(JSON.stringify(saved)).not.toContain("super-secret-password");
    expect(saved.ok && saved.value.loggedIn).toBe(true);
    // Signing in brings the courses and 作業 in by itself, and tells the student only a failure.
    expect(checkTronClass).toHaveBeenCalledOnce();
    await vi.waitFor(() => expect(checkTronClass).toHaveReturned());
    expect(pushed).toEqual([]);

    expect(await h.removeTronClassAccount()).toEqual({
      ok: true,
      value: undefined,
    });
    const after = await h.getTronClassStatus();
    expect(after.ok && after.value.configured).toBe(false);
  });
});

test("a background TronClass check that fails tells the student, now and on the next read", async () => {
  const h = make(null);
  checkTronClass.mockRejectedValueOnce(new ActionError("連不上學校"));
  h.checkInBackground();
  await vi.waitFor(() =>
    expect(pushed).toEqual(["TronClass 同步：連不上學校"]),
  );
  expect((await h.getState()).notice).toBe("TronClass 同步：連不上學校");
  expect((await h.getState()).notice).toBeNull();
});
