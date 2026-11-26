import { SessionManager } from "@earendil-works/pi-coding-agent";
import { mkdtemp, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { defaultData } from "../store";
import { contextBlock, withContext } from "./context";
import {
  buildItems,
  costOf,
  createAttachmentCache,
  friendlyError,
  latestLeaf,
  titleOf,
} from "./view";

const usage = (total: number) => ({
  input: 0,
  output: 0,
  cacheRead: 0,
  cacheWrite: 0,
  totalTokens: 0,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total },
});

const user = (text: string) =>
  ({ role: "user", content: text, timestamp: Date.now() }) as const;

const assistant = (
  content: unknown[],
  extra: { stopReason?: string; errorMessage?: string; cost?: number } = {},
) =>
  ({
    role: "assistant",
    content,
    api: "faux",
    provider: "faux",
    model: "faux",
    usage: usage(extra.cost ?? 0),
    stopReason: extra.stopReason ?? "stop",
    errorMessage: extra.errorMessage,
    timestamp: Date.now(),
  }) as never;

const toolResult = (id: string, text: string, isError = false) =>
  ({
    role: "toolResult",
    toolCallId: id,
    toolName: "powershell",
    content: [{ type: "text", text }],
    isError,
    timestamp: Date.now(),
  }) as never;

const text = (t: string) => ({ type: "text", text: t });
const call = (id: string, name: string, args: object) => ({
  type: "toolCall",
  id,
  name,
  arguments: args,
});

describe("grounding", () => {
  const grounding = {
    sources: [{ title: "mol.gov.tw", uri: "https://g.example/r/1" }],
    suggestionsHtml: "<div>chips</div>",
  };
  const grounded = (extra: object = {}) =>
    ({ ...(assistant([text("答案")]) as object), ...extra }) as never;

  it("puts the sources after the reply text", () => {
    const m = SessionManager.inMemory("C:\\");
    m.appendMessage(user("查"));
    m.appendMessage(grounded({ grounding }));
    const item = buildItems(m, { running: false })[1];
    expect(item).toMatchObject({
      role: "assistant",
      parts: [
        { type: "text", text: "答案" },
        {
          type: "sources",
          sources: grounding.sources,
          suggestionsHtml: "<div>chips</div>",
        },
      ],
    });
  });

  it("adds no part for a reply without sources", () => {
    const m = SessionManager.inMemory("C:\\");
    m.appendMessage(user("查"));
    m.appendMessage(grounded());
    m.appendMessage(grounded({ grounding: { sources: [] } }));
    const parts = buildItems(m, { running: false })[1];
    expect(
      parts?.role === "assistant" && parts.parts.map((p) => p.type),
    ).toEqual(["text", "text"]);
  });

  it("merges the grounding of a whole reply into one sources part at its end", () => {
    const m = SessionManager.inMemory("C:\\");
    m.appendMessage(user("查"));
    m.appendMessage(
      grounded({
        grounding: {
          sources: [
            { title: "a", uri: "https://a/" },
            { title: "b", uri: "https://b/" },
          ],
          suggestionsHtml: "<i>first</i>",
        },
      }),
    );
    m.appendMessage(
      grounded({
        grounding: {
          sources: [
            { title: "b again", uri: "https://b/" },
            { title: "c", uri: "https://c/" },
          ],
        },
      }),
    );
    m.appendMessage(
      grounded({
        grounding: { sources: [], suggestionsHtml: "<i>last</i>" },
      }),
    );
    m.appendMessage(grounded());
    m.appendMessage(user("再查"));
    m.appendMessage(
      grounded({
        grounding: { sources: [{ title: "d", uri: "https://d/" }] },
      }),
    );
    const items = buildItems(m, { running: false });
    const parts = (i: number) => {
      const item = items[i];
      return item?.role === "assistant" ? item.parts : [];
    };
    expect(parts(1).map((p) => p.type)).toEqual([
      "text",
      "text",
      "text",
      "text",
      "sources",
    ]);
    expect(parts(1).at(-1)).toEqual({
      type: "sources",
      sources: [
        { title: "a", uri: "https://a/" },
        { title: "b", uri: "https://b/" },
        { title: "c", uri: "https://c/" },
      ],
      suggestionsHtml: "<i>last</i>",
    });
    expect(parts(3).filter((p) => p.type === "sources")).toEqual([
      {
        type: "sources",
        sources: [{ title: "d", uri: "https://d/" }],
      },
    ]);
  });

  it("survives the conversation file and keeps each branch's own sources", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "grounding-"));
    const m = SessionManager.create("C:\\", dir);
    const u1 = m.appendMessage(user("甲"));
    m.appendMessage(
      grounded({
        grounding: {
          ...grounding,
          sources: [{ title: "a", uri: "https://a/" }],
        },
      }),
    );
    m.branch(u1);
    m.appendMessage(user("甲改"));
    m.appendMessage(
      grounded({
        grounding: {
          ...grounding,
          sources: [{ title: "b", uri: "https://b/" }],
        },
      }),
    );
    const reopened = SessionManager.open(m.getSessionFile()!, dir, "C:\\");
    const sourcesOf = (id: string) => {
      reopened.branch(id);
      const item = buildItems(reopened, { running: false }).find(
        (i) => i.role === "assistant",
      );
      return item?.role === "assistant"
        ? item.parts.flatMap((p) => (p.type === "sources" ? p.sources : []))
        : [];
    };
    const second = reopened
      .getEntries()
      .filter((e) => e.type === "message" && e.message.role === "assistant");
    expect(sourcesOf(second[0]!.id)).toEqual([
      { title: "a", uri: "https://a/" },
    ]);
    expect(sourcesOf(second[1]!.id)).toEqual([
      { title: "b", uri: "https://b/" },
    ]);
  });

  it("shows the no-search notice as a line in the reply that followed the retry", () => {
    const m = SessionManager.inMemory("C:\\");
    m.appendMessage(user("查"));
    m.appendMessage(
      grounded({
        content: [],
        stopReason: "error",
        errorMessage: "service unavailable: retry",
        originalError: "400 google_search is not supported",
      }),
    );
    m.appendMessage(
      grounded({ notice: "這個金鑰沒有開通 Google 搜尋，這次先不搜尋回答" }),
    );
    expect(buildItems(m, { running: false })[1]).toMatchObject({
      parts: [
        { type: "text", text: "答案" },
        {
          type: "notice",
          text: "這個金鑰沒有開通 Google 搜尋，這次先不搜尋回答",
        },
      ],
      error: null,
    });
  });

  it("shows the original error when the retry never came", () => {
    const m = SessionManager.inMemory("C:\\");
    m.appendMessage(user("查"));
    m.appendMessage(
      grounded({
        content: [],
        stopReason: "error",
        errorMessage: "service unavailable: retry",
        originalError: "400 google_search is not supported",
      }),
    );
    expect(buildItems(m, { running: false })[1]).toMatchObject({
      error: "AI 發生錯誤：400 google_search is not supported",
    });
  });
});

describe("buildItems", () => {
  it("shows a plain exchange", () => {
    const m = SessionManager.inMemory("C:\\");
    m.appendMessage(user("你好"));
    m.appendMessage(assistant([text("嗨")]));
    expect(buildItems(m, { running: false })).toMatchObject([
      { role: "user", text: "你好", branch: null },
      {
        role: "assistant",
        parts: [{ type: "text", text: "嗨" }],
        error: null,
        stopped: false,
      },
    ]);
  });

  it("merges replies and pairs tool calls with results", () => {
    const m = SessionManager.inMemory("C:\\");
    m.appendMessage(user("算平均"));
    m.appendMessage(
      assistant(
        [
          { type: "thinking", thinking: "用 PowerShell" },
          call("c1", "powershell", { command: "1+1" }),
          call("c2", "edit", {
            path: "a.md",
            edits: [{ oldText: "舊", newText: "新" }],
          }),
        ],
        { stopReason: "toolUse" },
      ),
    );
    m.appendMessage(toolResult("c1", "2"));
    m.appendMessage(toolResult("c2", "找不到", true));
    m.appendMessage(assistant([text("平均是 2")]));
    const items = buildItems(m, { running: false });
    expect(items).toHaveLength(2);
    const reply = items[1];
    if (reply?.role !== "assistant") throw new Error("no reply");
    expect(reply.parts.map((p) => p.type)).toEqual([
      "thinking",
      "tool",
      "tool",
      "text",
    ]);
    const [ps, edit] = reply.parts.filter((p) => p.type === "tool");
    expect(ps?.step).toMatchObject({
      tool: "powershell",
      summary: "1+1",
      status: "done",
      output: "2",
      change: null,
    });
    expect(edit?.step).toMatchObject({
      tool: "edit",
      summary: "a.md",
      status: "error",
      change: { path: "a.md", before: "舊", after: "新" },
    });
  });

  it("summarises an app tool by its result line, else its title", () => {
    const m = SessionManager.inMemory("C:\\");
    m.appendMessage(user("排打工"));
    m.appendMessage(
      assistant(
        [
          call("c1", "add_event", { title: "打工" }),
          call("c2", "add_event", { title: "讀書" }),
        ],
        { stopReason: "toolUse" },
      ),
    );
    m.appendMessage(toolResult("c1", "已新增行程「打工」\n其他細節"));
    const reply = buildItems(m, { running: true })[1];
    if (reply?.role !== "assistant") throw new Error("no reply");
    const [done, pending] = reply.parts.map((p) =>
      p.type === "tool" ? p.step.summary : null,
    );
    expect(done).toBe("已新增行程「打工」");
    expect(pending).toBe("讀書");
  });

  it("marks a tool without a result running while the run goes, stopped after", () => {
    const m = SessionManager.inMemory("C:\\");
    m.appendMessage(user("寫"));
    m.appendMessage(
      assistant([call("c1", "write", { path: "x.md", content: "內容" })], {
        stopReason: "toolUse",
      }),
    );
    const step = (running: boolean) => {
      const reply = buildItems(m, { running })[1];
      if (reply?.role !== "assistant" || reply.parts[0]?.type !== "tool")
        throw new Error("no step");
      return reply.parts[0].step;
    };
    expect(step(true)).toMatchObject({
      status: "running",
      change: { before: "", after: "內容" },
    });
    expect(step(false)).toMatchObject({ status: "error", output: "已停止" });
  });

  it("shows provider errors and 停止", () => {
    const m = SessionManager.inMemory("C:\\");
    m.appendMessage(user("a"));
    m.appendMessage(
      assistant([], { stopReason: "error", errorMessage: "429 quota" }),
    );
    m.appendMessage(user("b"));
    m.appendMessage(assistant([text("半")], { stopReason: "aborted" }));
    const items = buildItems(m, { running: false });
    expect(items[1]).toMatchObject({ error: "用量已達上限，請稍後再試" });
    expect(items[3]).toMatchObject({ stopped: true, error: null });
  });

  it("shows the versions of an edited message and finds each branch's end", () => {
    const m = SessionManager.inMemory("C:\\");
    const first = m.appendMessage(user("中文"));
    const firstReply = m.appendMessage(assistant([text("一")], { cost: 0.01 }));
    m.resetLeaf();
    const second = m.appendMessage(user("英文"));
    m.appendMessage(assistant([text("two")], { cost: 0.02 }));

    const items = buildItems(m, { running: false });
    expect(items[0]).toMatchObject({
      text: "英文",
      branch: { index: 1, count: 2, ids: [first, second] },
    });
    expect(latestLeaf(m, first)).toBe(firstReply);
    m.branch(latestLeaf(m, first));
    expect(buildItems(m, { running: false })[0]).toMatchObject({
      text: "中文",
      branch: { index: 0, count: 2 },
    });
    expect(costOf(m)).toBeCloseTo(0.03);
  });

  it("counts what compacting a long conversation cost", () => {
    const m = SessionManager.inMemory("C:\\");
    const first = m.appendMessage(user("a"));
    m.appendMessage(assistant([text("b")], { cost: 0.01 }));
    m.appendCompaction("摘要", first, 1000, undefined, false, usage(0.005));
    expect(costOf(m)).toBeCloseTo(0.015);
  });
});

describe("helpers", () => {
  it("titles a conversation by its first line", () => {
    expect(titleOf("\n  讀第1章\n整理")).toBe("讀第1章");
    expect(titleOf("字".repeat(40))).toBe(`${"字".repeat(30)}…`);
    expect(titleOf("")).toBe("新對話");
  });

  it("explains common provider errors", () => {
    expect(friendlyError("401 API key not valid")).toBe(
      "API 金鑰無效，請到設定檢查",
    );
    expect(
      friendlyError(
        '400: {"error":{"code":400,"status":"INVALID_ARGUMENT","details":[{"reason":"API_KEY_INVALID"}]}}',
      ),
    ).toBe("API 金鑰無效，請到設定檢查");
    // Not a bad key: the key may not use something (search without billing, say).
    expect(
      friendlyError('403: {"error":{"code":403,"status":"PERMISSION_DENIED"}}'),
    ).toBe("這個金鑰沒有使用這項功能的權限，請到設定檢查");
    expect(friendlyError("429 Too Many Requests")).toBe(
      "用量已達上限，請稍後再試",
    );
    expect(friendlyError("fetch failed")).toBe("連不上 AI 服務，請檢查網路");
    expect(friendlyError("boom")).toBe("AI 發生錯誤：boom");
  });
});

describe("attachments", () => {
  const block = (paths: string[]) =>
    contextBlock(defaultData(), "C:/x", {}, new Date(), paths);
  async function files() {
    const dir = await mkdtemp(path.join(os.tmpdir(), "view-"));
    const png = path.join(dir, "截圖.png");
    const pdf = path.join(dir, "題目.pdf");
    await writeFile(png, "pixels");
    await writeFile(pdf, "pdf");
    return { dir, png, pdf, gone: path.join(dir, "不見了.png") };
  }
  /** A user message; `images` are the inline images it was sent with (base64). */
  const withFiles = (paths: string[], body = "看一下", images: string[] = []) =>
    ({
      role: "user",
      content: [
        { type: "text", text: withContext(block(paths), body) },
        ...images.map((data) => ({
          type: "image",
          data,
          mimeType: "image/webp",
        })),
      ],
      timestamp: Date.now(),
    }) as never;
  const THUMB = "data:image/png;base64,T";

  it("lists what a message carries; what is on disk follows once it is looked up", async () => {
    const f = await files();
    const m = SessionManager.inMemory("C:\\");
    m.appendMessage(withFiles([f.png, f.pdf, f.gone]));
    const made: string[] = [];
    const cache = createAttachmentCache((bytes) => {
      made.push(Buffer.from(bytes).toString());
      return THUMB;
    });
    const first = buildItems(m, {
      running: false,
      attachments: cache.lookup,
    })[0];
    expect(first).toMatchObject({ role: "user", text: "看一下" });
    // Nothing is read while the view is built.
    expect(first?.role === "user" && first.attachments).toEqual([
      { path: f.png, name: "截圖.png", isImage: true, missing: false },
      { path: f.pdf, name: "題目.pdf", isImage: false, missing: false },
      { path: f.gone, name: "不見了.png", isImage: true, missing: false },
    ]);
    expect(await cache.resolve(m)).toBe(true);
    const later = buildItems(m, {
      running: false,
      attachments: cache.lookup,
    })[0];
    expect(later?.role === "user" && later.attachments).toEqual([
      {
        path: f.png,
        name: "截圖.png",
        isImage: true,
        missing: false,
        thumbnail: THUMB,
      },
      { path: f.pdf, name: "題目.pdf", isImage: false, missing: false },
      { path: f.gone, name: "不見了.png", isImage: true, missing: true },
    ]);
    expect(made).toEqual(["pixels"]);
  });

  it("makes the thumbnail from the inline image the message was sent with", async () => {
    const f = await files();
    const m = SessionManager.inMemory("C:\\");
    const inline = Buffer.from("resized webp").toString("base64");
    m.appendMessage(withFiles([f.png, f.pdf], "看", [inline]));
    m.appendMessage(withFiles([f.gone], "只剩圖", [inline]));
    const made: string[] = [];
    const cache = createAttachmentCache((bytes) => {
      made.push(Buffer.from(bytes).toString());
      return THUMB;
    });
    await cache.resolve(m);
    expect(made).toEqual(["resized webp", "resized webp"]);
    const items = buildItems(m, { running: false, attachments: cache.lookup });
    // The one inline image belongs to the one image the message had.
    expect(items[1]?.role === "user" && items[1].attachments).toEqual([
      {
        path: f.gone,
        name: "不見了.png",
        isImage: true,
        missing: true,
        thumbnail: THUMB,
      },
    ]);
  });

  it("looks each message and file up once, and again after a reset", async () => {
    const f = await files();
    const m = SessionManager.inMemory("C:\\");
    m.appendMessage(withFiles([f.png]));
    const make = vi.fn(() => THUMB);
    const cache = createAttachmentCache(make);
    expect(await cache.resolve(m)).toBe(true);
    expect(await cache.resolve(m)).toBe(false);
    expect(make).toHaveBeenCalledTimes(1);
    cache.reset();
    expect(await cache.resolve(m)).toBe(true);
    expect(make).toHaveBeenCalledTimes(2);
  });

  it("shows no thumbnail when the bytes are not an image", async () => {
    const f = await files();
    const m = SessionManager.inMemory("C:\\");
    m.appendMessage(withFiles([f.png]));
    const cache = createAttachmentCache(() => null);
    await cache.resolve(m);
    const item = buildItems(m, {
      running: false,
      attachments: cache.lookup,
    })[0];
    expect(item?.role === "user" && item.attachments[0]).toEqual({
      path: f.png,
      name: "截圖.png",
      isImage: true,
      missing: false,
    });
  });

  it("gives a plain message an empty list, and an attachment-only one an empty text", async () => {
    const f = await files();
    const m = SessionManager.inMemory("C:\\");
    m.appendMessage(user("嗨"));
    m.appendMessage(withFiles([f.pdf], ""));
    const items = buildItems(m, { running: false });
    expect(items[0]).toMatchObject({ text: "嗨", attachments: [] });
    expect(items[1]).toMatchObject({ text: "" });
  });

  it("titles a conversation by its first attachment when there is no text", () => {
    const message = withContext(block([path.join("C:", "a", "題目.pdf")]), "");
    expect(titleOf(message)).toBe("題目.pdf");
  });
});
