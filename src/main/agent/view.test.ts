import { SessionManager } from "@earendil-works/pi-coding-agent";
import { buildItems, costOf, friendlyError, latestLeaf, titleOf } from "./view";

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
    expect(friendlyError("fetch failed")).toBe("連不上 AI 服務，請檢查網路");
    expect(friendlyError("boom")).toBe("AI 發生錯誤：boom");
  });
});
