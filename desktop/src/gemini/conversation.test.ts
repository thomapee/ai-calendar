// @vitest-environment node
import { PassThrough } from "node:stream";
import { describe, expect, it, vi } from "vitest";
import { AcpConnection, methodNotFound } from "./acp";
import {
  Conversation,
  SESSION_NEW_TIMEOUT_MS,
  type ConversationDeps,
  type Decision,
} from "./conversation";
import { QuarantineError } from "./quarantine";
import type { AgentEntry, AgentTurn } from "./snapshot";

const WS = "C:\\Users\\X\\Documents\\AI日曆工作區";
const SESSION = "sess-1";

type Msg = {
  jsonrpc: "2.0";
  id?: number;
  method?: string;
  params?: Record<string, unknown>;
  result?: unknown;
  error?: unknown;
};

const OPTIONS = [
  {
    optionId: "proceed_always",
    name: "Allow for this session",
    kind: "allow_always",
  },
  { optionId: "proceed_once", name: "Allow", kind: "allow_once" },
  { optionId: "cancel", name: "Reject", kind: "reject_once" },
];

/** The agent side of a PassThrough pair, scripted by the test. */
function setup(over: Partial<ConversationDeps> = {}) {
  const stdin = new PassThrough();
  const stdout = new PassThrough();
  const fromClient: Msg[] = [];
  let buf = "";
  stdin.setEncoding("utf8");
  stdin.on("data", (d: string) => {
    buf += d;
    let i;
    while ((i = buf.indexOf("\n")) >= 0) {
      fromClient.push(JSON.parse(buf.slice(0, i)) as Msg);
      buf = buf.slice(i + 1);
    }
  });
  const pushed: Array<{ turn: AgentTurn; entries: AgentEntry[] }> = [];
  let decide: (toolCall: unknown) => Decision = () => ({
    action: "refuse",
    reason: "unsupported",
  });
  let clock = 1_000_000;
  // eslint-disable-next-line prefer-const
  let conv: Conversation;
  const conn = new AcpConnection(
    { stdin, stdout },
    {
      onRequest: (method, params) =>
        method === "session/request_permission"
          ? conv.handlePermission(params)
          : Promise.reject(methodNotFound(method)),
      onNotification: (method, params) => {
        if (method === "session/update") conv.handleUpdate(params);
      },
    },
  );
  let connected = true;
  const deps: ConversationDeps = {
    connection: () => (connected ? conn : null),
    mcp: { url: "http://127.0.0.1:40000/mcp", token: "mcp-token" },
    workspace: WS,
    beforeSession: () => Promise.resolve(null),
    decide: (toolCall) => decide(toolCall),
    onChange: (s) => pushed.push(s),
    log: () => {},
    now: () => clock,
    ...over,
  };
  conv = new Conversation(deps);

  let nextAgentId = 0;
  const send = (m: Msg) => stdout.write(JSON.stringify(m) + "\n");
  const agent = {
    /** The first client message with this method not taken yet. */
    async next(method: string): Promise<Msg> {
      let found: Msg | undefined;
      await vi.waitFor(() => {
        found = fromClient.find((m) => m.method === method && !taken.has(m));
        expect(found, `client sent ${method}`).toBeDefined();
      });
      taken.add(found!);
      return found!;
    },
    reply: (id: number, result: unknown) =>
      send({ jsonrpc: "2.0", id, result }),
    error: (id: number, error: unknown) => send({ jsonrpc: "2.0", id, error }),
    update: (update: Record<string, unknown>) =>
      send({
        jsonrpc: "2.0",
        method: "session/update",
        params: { sessionId: SESSION, update },
      }),
    /** Sends session/request_permission and resolves with the client's answer. */
    async ask(toolCall: unknown, options = OPTIONS): Promise<unknown> {
      const id = nextAgentId++;
      send({
        jsonrpc: "2.0",
        id,
        method: "session/request_permission",
        params: { sessionId: SESSION, options, toolCall },
      });
      let answer: Msg | undefined;
      await vi.waitFor(() => {
        answer = fromClient.find(
          (m) => m.id === id && m.method === undefined && "result" in m,
        );
        expect(answer).toBeDefined();
      });
      return answer!.result;
    },
    /** Answers session/new, then returns the session/prompt message. */
    async startTurn(): Promise<Msg> {
      const created = await agent.next("session/new");
      agent.reply(created.id!, { sessionId: SESSION });
      return agent.next("session/prompt");
    },
  };
  const taken = new Set<Msg>();
  return {
    conv,
    agent,
    pushed,
    fromClient,
    setDecide: (d: typeof decide) => (decide = d),
    tick: (ms: number) => (clock += ms),
    disconnect: () => (connected = false),
    entries: () => conv.state().entries,
    turn: () => conv.state().turn,
  };
}

const shellCall = (id = "run_shell_command__1") => ({
  toolCallId: id,
  status: "pending",
  title: "python main.py",
  content: [
    {
      type: "content",
      content: {
        type: "text",
        text: `[current working directory ${WS}] (執行程式)`,
      },
    },
  ],
  locations: [],
  kind: "execute",
});

describe("Conversation", () => {
  it("the first send creates the session with cwd = workspace and the planner server", async () => {
    const t = setup();
    expect(await t.conv.send("今天有什麼事？")).toBe(true);
    const created = await t.agent.next("session/new");
    expect(created.params).toEqual({
      cwd: WS,
      mcpServers: [
        {
          type: "http",
          name: "planner",
          url: "http://127.0.0.1:40000/mcp",
          headers: [{ name: "Authorization", value: "Bearer mcp-token" }],
        },
      ],
    });
    t.agent.reply(created.id!, { sessionId: SESSION });
    const prompt = await t.agent.next("session/prompt");
    expect(prompt.params).toEqual({
      sessionId: SESSION,
      prompt: [{ type: "text", text: "今天有什麼事？" }],
    });
    expect(t.entries()[0]).toMatchObject({
      type: "user",
      text: "今天有什麼事？",
    });
    t.agent.reply(prompt.id!, { stopReason: "end_turn" });
    await vi.waitFor(() => expect(t.turn()).toEqual({ state: "idle" }));

    // The second turn reuses the session.
    await t.conv.send("再一次");
    const second = await t.agent.next("session/prompt");
    expect(second.params).toMatchObject({ sessionId: SESSION });
    expect(t.fromClient.filter((m) => m.method === "session/new")).toHaveLength(
      1,
    );
  });

  it("send without a ready runtime returns false", async () => {
    const t = setup();
    t.disconnect();
    expect(await t.conv.send("hi")).toBe(false);
    expect(t.entries()).toEqual([]);
  });

  it("agent_message_chunk streams into one reply entry", async () => {
    const t = setup();
    await t.conv.send("hi");
    const prompt = await t.agent.startTurn();
    t.agent.update({
      sessionUpdate: "agent_message_chunk",
      content: { type: "text", text: "好的，" },
    });
    t.agent.update({
      sessionUpdate: "agent_message_chunk",
      content: { type: "text", text: "完成了。" },
    });
    await vi.waitFor(() =>
      expect(t.entries().filter((e) => e.type === "reply")).toEqual([
        {
          type: "reply",
          id: expect.any(String) as string,
          text: "好的，完成了。",
        },
      ]),
    );
    expect(t.turn()).toMatchObject({ state: "running", phase: "working" });
    t.agent.reply(prompt.id!, { stopReason: "end_turn" });
    await vi.waitFor(() => expect(t.turn()).toEqual({ state: "idle" }));
  });

  it("agent_thought_chunk sets phase thinking and its text is never stored", async () => {
    const t = setup();
    await t.conv.send("hi");
    await t.agent.startTurn();
    t.agent.update({
      sessionUpdate: "agent_message_chunk",
      content: { type: "text", text: "a" },
    });
    t.agent.update({
      sessionUpdate: "agent_thought_chunk",
      content: { type: "text", text: "SECRET-THOUGHT" },
    });
    await vi.waitFor(() =>
      expect(t.turn()).toMatchObject({ state: "running", phase: "thinking" }),
    );
    expect(JSON.stringify(t.pushed)).not.toContain("SECRET-THOUGHT");
  });

  it("a reply after a tool starts a new reply entry", async () => {
    const t = setup();
    await t.conv.send("hi");
    await t.agent.startTurn();
    t.agent.update({
      sessionUpdate: "agent_message_chunk",
      content: { type: "text", text: "先查一下" },
    });
    t.agent.update({
      sessionUpdate: "tool_call",
      toolCallId: "read_file__1",
      status: "in_progress",
      title: "Read",
      kind: "read",
    });
    t.agent.update({
      sessionUpdate: "agent_message_chunk",
      content: { type: "text", text: "查好了" },
    });
    await vi.waitFor(() =>
      expect(t.entries().map((e) => e.type)).toEqual([
        "user",
        "reply",
        "tool",
        "reply",
      ]),
    );
  });

  it('tool_call and tool_call_update map kind, status and plannerTool from a toolCallId "mcp_planner_<name>__…"', async () => {
    const t = setup();
    await t.conv.send("hi");
    await t.agent.startTurn();
    t.agent.update({
      sessionUpdate: "tool_call",
      toolCallId:
        "mcp_planner_get_today__mcp_planner_get_today_1795110744969_0",
      status: "in_progress",
      title: "get_today (planner MCP Server)",
      kind: "other",
    });
    t.agent.update({
      sessionUpdate: "tool_call",
      toolCallId: "web_fetch__1",
      status: "pending",
      title: "x",
      kind: "fetch",
    });
    t.agent.update({
      sessionUpdate: "tool_call",
      toolCallId: "odd__1",
      status: "pending",
      title: "x",
      kind: "teleport",
    });
    await vi.waitFor(() => expect(t.entries()).toHaveLength(4));
    expect(t.entries().slice(1)).toEqual([
      {
        type: "tool",
        id: expect.any(String) as string,
        kind: "other",
        plannerTool: "get_today",
        status: "running",
        reason: null,
      },
      {
        type: "tool",
        id: expect.any(String) as string,
        kind: "fetch",
        plannerTool: null,
        status: "running",
        reason: null,
      },
      {
        type: "tool",
        id: expect.any(String) as string,
        kind: "other",
        plannerTool: null,
        status: "running",
        reason: null,
      },
    ]);
    t.agent.update({
      sessionUpdate: "tool_call_update",
      toolCallId:
        "mcp_planner_get_today__mcp_planner_get_today_1795110744969_0",
      status: "completed",
    });
    t.agent.update({
      sessionUpdate: "tool_call_update",
      toolCallId: "web_fetch__1",
      status: "failed",
    });
    await vi.waitFor(() =>
      expect(
        t
          .entries()
          .slice(1, 3)
          .map((e) => e.type === "tool" && e.status),
      ).toEqual(["done", "failed"]),
    );
  });

  it("a pending execute tool_call sets phase preparing-command", async () => {
    const t = setup();
    await t.conv.send("hi");
    await t.agent.startTurn();
    t.agent.update({ sessionUpdate: "tool_call", ...shellCall() });
    await vi.waitFor(() =>
      expect(t.turn()).toMatchObject({ phase: "preparing-command" }),
    );
  });

  it("the turn counts seconds from send", async () => {
    const t = setup();
    await t.conv.send("hi");
    await t.agent.startTurn();
    t.tick(4_500);
    t.conv.tick();
    expect(t.turn()).toMatchObject({ state: "running", elapsedS: 4 });
  });

  it("cancel() sends session/cancel and stopReason cancelled appends the cancelled notice", async () => {
    const t = setup();
    await t.conv.send("hi");
    const prompt = await t.agent.startTurn();
    t.conv.cancel();
    const cancel = await t.agent.next("session/cancel");
    expect(cancel.params).toEqual({ sessionId: SESSION });
    expect(cancel.id).toBeUndefined();
    t.agent.reply(prompt.id!, { stopReason: "cancelled" });
    await vi.waitFor(() => expect(t.turn()).toEqual({ state: "idle" }));
    expect(t.entries().at(-1)).toMatchObject({
      type: "notice",
      code: "cancelled",
    });
  });

  it("maps PLANNER_* markers: BAD_KEY, NO_CREDIT and NO_KEY give bad_key, no_credit and no_key; anything else gives unavailable with retryText", async () => {
    const cases: Array<[unknown, string, string | null]> = [
      [
        {
          code: 400,
          message: '{"error":{"code":400,"message":"PLANNER_BAD_KEY"}}',
        },
        "bad_key",
        null,
      ],
      [
        { code: 400, message: "x", data: { detail: "PLANNER_NO_CREDIT" } },
        "no_credit",
        null,
      ],
      [{ code: 400, message: "PLANNER_NO_KEY" }, "no_key", null],
      [{ code: 400, message: "PLANNER_UNAVAILABLE" }, "unavailable", "幫我排"],
      [
        { code: 500, message: "Incomplete JSON segment at the end" },
        "unavailable",
        "幫我排",
      ],
    ];
    for (const [error, code, retryText] of cases) {
      const t = setup();
      await t.conv.send("幫我排");
      const prompt = await t.agent.startTurn();
      t.agent.error(prompt.id!, error);
      await vi.waitFor(() => expect(t.turn()).toEqual({ state: "idle" }));
      expect(t.entries().at(-1)).toEqual({
        type: "error",
        id: expect.any(String) as string,
        code,
        retryText,
      });
    }
  });

  it("停止 while session/new is unanswered ends the turn as cancelled, and its late answer is ignored", async () => {
    const t = setup();
    await t.conv.send("hi");
    const created = await t.agent.next("session/new");
    t.conv.cancel();
    expect(t.turn()).toEqual({ state: "idle" });
    expect(t.entries().at(-1)).toMatchObject({
      type: "notice",
      code: "cancelled",
    });
    t.agent.reply(created.id!, { sessionId: SESSION });
    await t.conv.send("again");
    await t.agent.next("session/new");
    expect(t.fromClient.map((m) => m.method)).not.toContain("session/cancel");
    expect(t.fromClient.map((m) => m.method)).not.toContain("session/prompt");
  });

  it("停止 while beforeSession runs sends no session/new", async () => {
    let release!: () => void;
    const t = setup({
      beforeSession: () => new Promise((r) => (release = () => r(null))),
    });
    await t.conv.send("hi");
    t.conv.cancel();
    expect(t.turn()).toEqual({ state: "idle" });
    release();
    await new Promise((r) => setTimeout(r, 20));
    expect(t.fromClient.map((m) => m.method)).not.toContain("session/new");
  });

  it("a session/new that never answers ends the turn as unavailable after 60 s", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const t = setup();
      await t.conv.send("幫我排");
      await t.agent.next("session/new");
      expect(SESSION_NEW_TIMEOUT_MS).toBe(60_000);
      await vi.advanceTimersByTimeAsync(SESSION_NEW_TIMEOUT_MS - 1_000);
      expect(t.turn()).toMatchObject({ state: "running" });
      await vi.advanceTimersByTimeAsync(1_000);
      expect(t.turn()).toEqual({ state: "idle" });
      expect(t.entries().at(-1)).toEqual({
        type: "error",
        id: expect.any(String) as string,
        code: "unavailable",
        retryText: "幫我排",
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("a failed session/new ends the turn with an error and retries the session next send", async () => {
    const t = setup();
    await t.conv.send("hi");
    const created = await t.agent.next("session/new");
    t.agent.error(created.id!, { code: -32603, message: "PLANNER_NO_KEY" });
    await vi.waitFor(() => expect(t.turn()).toEqual({ state: "idle" }));
    expect(t.entries().at(-1)).toMatchObject({ type: "error", code: "no_key" });
    await t.conv.send("again");
    await t.agent.next("session/new");
  });

  it("an allow decision replies with the allow_once option", async () => {
    const t = setup();
    t.setDecide(() => ({ action: "allow" }));
    await t.conv.send("hi");
    await t.agent.startTurn();
    await expect(
      t.agent.ask({ ...shellCall(), kind: "edit" }),
    ).resolves.toEqual({
      outcome: { outcome: "selected", optionId: "proceed_once" },
    });
  });

  it("a save ask shows the file and folder and waits for answer()", async () => {
    const t = setup();
    const DESKTOP = "C:\\Users\\X\\Desktop";
    t.setDecide(() => ({
      action: "ask",
      ask: { kind: "save", file: "報告.md", folder: DESKTOP },
    }));
    await t.conv.send("hi");
    await t.agent.startTurn();
    const answered = t.agent.ask({ ...shellCall(), kind: "edit" });
    await vi.waitFor(() =>
      expect(t.entries().at(-1)).toMatchObject({ type: "ask", answer: null }),
    );
    const ask = t.entries().at(-1)!;
    expect(ask).toEqual({
      type: "ask",
      id: expect.any(String) as string,
      kind: "save",
      file: "報告.md",
      folder: DESKTOP,
      answer: null,
    });
    expect(t.conv.answer(ask.id, false)).toBe(true);
    await expect(answered).resolves.toEqual({
      outcome: { outcome: "selected", optionId: "cancel" },
    });
  });

  it("an ask waits for answer() and replies with the allow_once or reject_once option", async () => {
    const t = setup();
    t.setDecide(() => ({
      action: "ask",
      ask: {
        kind: "command",
        command: "python main.py",
        folder: WS,
        description: "執行程式",
      },
    }));
    await t.conv.send("hi");
    await t.agent.startTurn();
    t.agent.update({ sessionUpdate: "tool_call", ...shellCall() });
    const answered = t.agent.ask(shellCall());
    await vi.waitFor(() =>
      expect(t.entries().at(-1)).toMatchObject({ type: "ask", answer: null }),
    );
    const ask = t.entries().at(-1)!;
    expect(ask).toEqual({
      type: "ask",
      id: expect.any(String) as string,
      kind: "command",
      command: "python main.py",
      folder: WS,
      description: "執行程式",
      answer: null,
    });
    expect(t.turn()).toMatchObject({ phase: "waiting-for-you" });
    expect(t.conv.answer(ask.id, true)).toBe(true);
    await expect(answered).resolves.toEqual({
      outcome: { outcome: "selected", optionId: "proceed_once" },
    });
    expect(t.entries().find((e) => e.id === ask.id)).toMatchObject({
      answer: "allowed",
    });

    const second = t.agent.ask(shellCall("run_shell_command__2"));
    await vi.waitFor(() =>
      expect(t.entries().at(-1)).toMatchObject({ type: "ask", answer: null }),
    );
    t.conv.answer(t.entries().at(-1)!.id, false);
    await expect(second).resolves.toEqual({
      outcome: { outcome: "selected", optionId: "cancel" },
    });
    expect(t.entries().at(-1)).toMatchObject({ answer: "refused" });
  });

  it("answer() for an unknown or answered ask returns false", async () => {
    const t = setup();
    t.setDecide(() => ({
      action: "ask",
      ask: { kind: "command", command: "x", folder: WS, description: null },
    }));
    await t.conv.send("hi");
    await t.agent.startTurn();
    const answered = t.agent.ask(shellCall());
    await vi.waitFor(() => expect(t.entries().at(-1)?.type).toBe("ask"));
    const id = t.entries().at(-1)!.id;
    expect(t.conv.answer("nope", true)).toBe(false);
    expect(t.conv.answer(id, false)).toBe(true);
    expect(t.conv.answer(id, true)).toBe(false);
    await answered;
  });

  it("no allow_once option → cancelled", async () => {
    const t = setup();
    t.setDecide(() => ({ action: "allow" }));
    await t.conv.send("hi");
    await t.agent.startTurn();
    const onlyAlways = [OPTIONS[0]!, OPTIONS[2]!];
    await expect(t.agent.ask(shellCall(), onlyAlways)).resolves.toEqual({
      outcome: { outcome: "cancelled" },
    });
    t.setDecide(() => ({ action: "refuse", reason: "install" }));
    await expect(t.agent.ask(shellCall(), [OPTIONS[1]!])).resolves.toEqual({
      outcome: { outcome: "cancelled" },
    });
  });

  it("a refuse marks the tool entry refused with its reason", async () => {
    const t = setup();
    t.setDecide(() => ({ action: "refuse", reason: "install" }));
    await t.conv.send("hi");
    await t.agent.startTurn();
    t.agent.update({ sessionUpdate: "tool_call", ...shellCall() });
    await expect(t.agent.ask(shellCall())).resolves.toEqual({
      outcome: { outcome: "selected", optionId: "cancel" },
    });
    // Gemini CLI then reports the call failed; refused stays.
    t.agent.update({
      sessionUpdate: "tool_call_update",
      toolCallId: "run_shell_command__1",
      status: "failed",
    });
    await vi.waitFor(() =>
      expect(t.entries().filter((e) => e.type === "tool")).toEqual([
        {
          type: "tool",
          id: expect.any(String) as string,
          kind: "execute",
          plannerTool: null,
          status: "refused",
          reason: "install",
        },
      ]),
    );
  });

  it("send during a turn returns false", async () => {
    const t = setup();
    expect(await t.conv.send("one")).toBe(true);
    expect(await t.conv.send("two")).toBe(false);
    expect(t.entries().filter((e) => e.type === "user")).toHaveLength(1);
  });

  it("runtimeRestarted() drops the session, fails a running turn and appends the restarted notice", async () => {
    const t = setup();
    t.setDecide(() => ({
      action: "ask",
      ask: { kind: "command", command: "x", folder: WS, description: null },
    }));
    await t.conv.send("hi");
    const prompt = await t.agent.startTurn();
    t.agent.update({ sessionUpdate: "tool_call", ...shellCall() });
    void t.agent.ask(shellCall());
    await vi.waitFor(() => expect(t.entries().at(-1)?.type).toBe("ask"));
    const askId = t.entries().at(-1)!.id;
    t.conv.runtimeRestarted();
    expect(t.turn()).toEqual({ state: "idle" });
    expect(t.entries().at(-1)).toMatchObject({
      type: "notice",
      code: "restarted",
    });
    expect(t.entries().find((e) => e.type === "tool")).toMatchObject({
      status: "failed",
    });
    expect(t.conv.answer(askId, true)).toBe(false);
    // A late answer from the old process changes nothing.
    t.agent.reply(prompt.id!, { stopReason: "end_turn" });
    await t.conv.send("again");
    const created = await t.agent.next("session/new");
    expect(created).toBeDefined();
  });

  it("reset() cancels a running turn and clears the entries", async () => {
    const t = setup();
    await t.conv.send("hi");
    const prompt = await t.agent.startTurn();
    t.conv.reset();
    await t.agent.next("session/cancel");
    expect(t.conv.state()).toEqual({ turn: { state: "idle" }, entries: [] });
    t.agent.reply(prompt.id!, { stopReason: "cancelled" });
    await new Promise((r) => setTimeout(r, 20));
    expect(t.conv.state().entries).toEqual([]);
    await t.conv.send("new");
    await t.agent.next("session/new");
  });

  it("beforeSession's quarantine appends the quarantined notice before session/new", async () => {
    const t = setup({ beforeSession: () => Promise.resolve("quarantined") });
    await t.conv.send("hi");
    await t.agent.next("session/new");
    expect(t.entries().map((e) => e.type)).toEqual(["user", "notice"]);
    expect(t.entries()[1]).toMatchObject({ code: "quarantined" });
  });

  it("a QuarantineError appends quarantine_failed and creates no session", async () => {
    let calls = 0;
    const t = setup({
      beforeSession: () => {
        calls++;
        return calls === 1
          ? Promise.reject(new QuarantineError("EBUSY"))
          : Promise.resolve(null);
      },
    });
    await t.conv.send("hi");
    await vi.waitFor(() => expect(t.turn()).toEqual({ state: "idle" }));
    expect(t.entries().at(-1)).toMatchObject({
      type: "error",
      code: "quarantine_failed",
      retryText: null,
    });
    expect(t.fromClient.some((m) => m.method === "session/new")).toBe(false);
    // Once the student moved it, the next send checks again and starts the session.
    await t.conv.send("again");
    await t.agent.next("session/new");
  });

  it("state() equals the last pushed snapshot", async () => {
    const t = setup();
    await t.conv.send("hi");
    const prompt = await t.agent.startTurn();
    t.agent.update({
      sessionUpdate: "agent_message_chunk",
      content: { type: "text", text: "好" },
    });
    await vi.waitFor(() => expect(t.entries().at(-1)?.type).toBe("reply"));
    expect(t.conv.state()).toEqual(t.pushed.at(-1));
    t.agent.reply(prompt.id!, { stopReason: "end_turn" });
    await vi.waitFor(() => expect(t.turn()).toEqual({ state: "idle" }));
    expect(t.conv.state()).toEqual(t.pushed.at(-1));
  });

  it("ignores updates for another session", async () => {
    const t = setup();
    await t.conv.send("hi");
    await t.agent.startTurn();
    t.conv.handleUpdate({
      sessionId: "other",
      update: {
        sessionUpdate: "agent_message_chunk",
        content: { type: "text", text: "x" },
      },
    });
    expect(t.entries().map((e) => e.type)).toEqual(["user"]);
  });
});
