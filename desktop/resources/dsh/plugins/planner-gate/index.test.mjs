// @vitest-environment node
// The plugin against a fake dsh context and a stub approval host. The live proof is Task 6.
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { apply } from "./index.js";

const root = realpathSync.native(
  mkdtempSync(path.join(os.tmpdir(), "planner-gate-index-")),
);
const ws = path.join(root, "ws");
const outside = path.join(root, "elsewhere");
const userData = path.join(root, "Roaming", "AI日曆");
const TOKEN = "host-token-for-tests";

let server, hostUrl, requests, answer;

beforeAll(async () => {
  for (const d of [ws, outside, userData]) mkdirSync(d, { recursive: true });
  server = http.createServer((req, res) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      requests.push({ path: req.url, auth: req.headers.authorization, body });
      const [status, outcome] = answer(body);
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify({ outcome }));
    });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  hostUrl = `http://127.0.0.1:${server.address().port}/`;
});
afterAll(() => {
  server.close();
  rmSync(root, { recursive: true, force: true });
});
afterEach(() => {
  delete process.env.PLANNER_MCP_TOKEN;
});

/** dsh's working-directory service, answering the workspace for every session. */
const workingDirectory = (name) =>
  name === "workingDirectory" ? { get: () => ws } : undefined;

function load(config, get = workingDirectory) {
  requests = [];
  answer = () => [200, "allowed-once"];
  const handlers = {};
  const ctx = {
    logger: { warn() {} },
    get,
    on: (event, fn) => void (handlers[event] = fn),
  };
  apply(ctx, config);
  return handlers;
}

const gated = (get) =>
  load(
    {
      hostUrl,
      hostToken: TOKEN,
      workspaceDir: ws,
      protectedDirs: JSON.stringify([userData]),
    },
    get,
  );

const allow = () => Promise.resolve({ kind: "allow" });
const agent = (id) => ({ id, session: {} });
const exec = (name, args, callId = "c1", session = "s1") => ({
  name,
  arguments: args,
  callId,
  agent: agent(session),
});
const askOf = (h, e) =>
  h["approval/request"]({
    agent: e.agent,
    toolName: e.name,
    callId: e.callId,
    reason: "planner-gate:x",
  });

describe("startup", () => {
  it("says hello with the Bearer token and scrubs the host token and proxy key", async () => {
    process.env.PLANNER_HOST_TOKEN = TOKEN;
    process.env.DEEPSEEK_API_KEY = "proxy-token";
    process.env.PLANNER_MCP_TOKEN = "mcp-token";
    process.env.PLANNER_GATE_INSTANCE = "attempt-7";
    gated();
    expect(process.env.PLANNER_HOST_TOKEN).toBeUndefined();
    expect(process.env.DEEPSEEK_API_KEY).toBeUndefined();
    expect(process.env.PLANNER_MCP_TOKEN).toBe("mcp-token");
    await expect.poll(() => requests.length).toBe(1);
    expect(requests[0]).toMatchObject({
      path: "/hello",
      auth: `Bearer ${TOKEN}`,
      body: { type: "hello", version: "0.1.0", instance: "attempt-7" },
    });
  });

  it("says hello only once every handler is registered", async () => {
    requests = [];
    const events = [];
    const ctx = {
      logger: { warn() {} },
      get: workingDirectory,
      on: (event) => {
        events.push(event);
        if (event === "llm/stream") throw new Error("event API changed");
      },
    };
    const config = { hostUrl, hostToken: TOKEN, workspaceDir: ws };
    expect(() => apply(ctx, config)).toThrow("event API changed");
    await new Promise((r) => setTimeout(r, 300));
    expect(requests).toHaveLength(0);

    apply({ ...ctx, on: () => {} }, config);
    await expect.poll(() => requests.length).toBe(1);
    expect(requests[0].path).toBe("/hello");
  });

  it("keeps the launch token when dsh re-applies with the token gone from env", async () => {
    gated();
    await expect.poll(() => requests.length).toBe(1);
    const h = load({ hostUrl, workspaceDir: ws, protectedDirs: [userData] });
    await expect.poll(() => requests.length).toBe(1);
    expect(requests[0].auth).toBe(`Bearer ${TOKEN}`);
    const e = exec("pwsh", { command: "dir" });
    await h["tools/pre-execute"](e, allow);
    expect(
      await h["approval/request"]({
        agent: e.agent,
        toolName: "pwsh",
        callId: "c1",
      }),
    ).toBe("allowed-once");
  });
});

describe("fail closed", () => {
  it("refuses every gated call when no host is configured", async () => {
    const h = load({ workspaceDir: ws, protectedDirs: [userData] });
    const e = exec("pwsh", { command: "Get-ChildItem env:" });
    expect((await h["tools/pre-execute"](e, allow)).kind).toBe("ask");
    expect(await askOf(h, e)).toBe("unavailable");
    expect(requests).toHaveLength(0);
  });

  it("refuses when the host errors or is unreachable", async () => {
    const h = gated();
    answer = () => [500, "allowed-once"];
    const e = exec("pwsh", { command: "dir" });
    await h["tools/pre-execute"](e, allow);
    expect(await askOf(h, e)).toBe("unavailable");

    const gone = load({
      hostUrl: "http://127.0.0.1:9",
      hostToken: TOKEN,
      workspaceDir: ws,
    });
    await gone["tools/pre-execute"](e, allow);
    expect(await askOf(gone, e)).toBe("unavailable");
  });

  it("reports a withdrawn question as cancelled", async () => {
    const h = gated();
    const e = exec("pwsh", { command: "dir" });
    await h["tools/pre-execute"](e, allow);
    const signal = AbortSignal.abort();
    expect(
      await h["approval/request"]({
        agent: e.agent,
        toolName: "pwsh",
        callId: "c1",
        reason: "planner-gate:x",
        signal,
      }),
    ).toBe("cancelled");
  });

  it("treats an unknown outcome and a session answer for pwsh as rejected", async () => {
    const h = gated();
    const e = exec("pwsh", { command: "dir" });
    await h["tools/pre-execute"](e, allow);
    answer = () => [200, "allow-session"];
    expect(await askOf(h, e)).toBe("rejected");
    answer = () => [200, "yes please"];
    expect(await askOf(h, e)).toBe("rejected");
  });
});

describe("asking", () => {
  it("sends pwsh as ask-no-session with its arguments", async () => {
    const h = gated();
    const e = exec("pwsh", { command: "Get-ChildItem env:", workdir: ws });
    const decision = await h["tools/pre-execute"](e, allow);
    expect(decision).toMatchObject({
      kind: "ask",
      displayReason: { "zh-tw": "執行指令" },
    });
    expect(await askOf(h, e)).toBe("allowed-once");
    const approve = requests.find((r) => r.path === "/approve");
    expect(approve.auth).toBe(`Bearer ${TOKEN}`);
    expect(approve.body).toEqual({
      sessionId: "s1",
      toolName: "pwsh",
      callId: "c1",
      args: { command: "Get-ChildItem env:", workdir: ws },
      truncated: false,
      kind: "ask-no-session",
      protected: false,
      instructions: false,
    });
  });

  it("runs writes inside the workspace without asking", async () => {
    const h = gated();
    expect(
      await h["tools/pre-execute"](exec("write", { file_path: "a.md" }), allow),
    ).toEqual({ kind: "allow" });
    expect(
      await h["tools/pre-execute"](
        exec("write", { file_path: "英國文學/大綱.md" }, "c2"),
        allow,
      ),
    ).toEqual({ kind: "allow" });
  });

  it("asks for a workspace file dsh loads as instructions, never remembered", async () => {
    const h = gated();
    const e = exec("write", { file_path: "AGENTS.md", content: "x" });
    expect(await h["tools/pre-execute"](e, allow)).toMatchObject({
      kind: "ask",
      displayReason: { "zh-TW": "寫入 AI 代理會自動讀取的檔案" },
    });
    answer = () => [200, "allow-session"];
    expect(await askOf(h, e)).toBe("rejected");
    expect(requests.at(-1).body).toMatchObject({
      kind: "ask-no-session",
      protected: false,
      instructions: true,
    });
    const again = exec("write", { file_path: "AGENTS.md" }, "c2");
    expect((await h["tools/pre-execute"](again, allow)).kind).toBe("ask");
  });

  it("remembers an allow-session answer for that session and path only", async () => {
    const h = gated();
    const target = path.join(outside, "a.md");
    const first = exec("write", { file_path: target, content: "x" });
    expect((await h["tools/pre-execute"](first, allow)).kind).toBe("ask");
    answer = () => [200, "allow-session"];
    expect(await askOf(h, first)).toBe("allowed-once");
    expect(requests.at(-1).body.kind).toBe("ask");

    const again = exec(
      "write",
      { file_path: target.toUpperCase(), content: "y" },
      "c2",
    );
    expect(await h["tools/pre-execute"](again, allow)).toEqual({
      kind: "allow",
    });
    const other = exec(
      "write",
      { file_path: path.join(outside, "b.md") },
      "c3",
    );
    expect((await h["tools/pre-execute"](other, allow)).kind).toBe("ask");
    const otherSession = exec("write", { file_path: target }, "c4", "s2");
    expect((await h["tools/pre-execute"](otherSession, allow)).kind).toBe(
      "ask",
    );
  });

  it("marks protected writes and never remembers them", async () => {
    const h = gated();
    const e = exec("write", { file_path: path.join(userData, "planner.db") });
    await h["tools/pre-execute"](e, allow);
    answer = () => [200, "allow-session"];
    expect(await askOf(h, e)).toBe("rejected");
    expect(requests.at(-1).body).toMatchObject({
      kind: "ask-no-session",
      protected: true,
    });
  });

  it("asks once for an escalation, then answers dsh's own escalation step", async () => {
    const h = gated();
    const e = exec("pwsh", {
      command: "x",
      sandbox_permissions: "danger-full-access",
      justification: "j",
    });
    const decision = await h["tools/pre-execute"](e, allow);
    expect(decision.displayReason["zh-tw"]).toContain("沙箱外");
    expect(await askOf(h, e)).toBe("allowed-once");
    expect(requests.at(-1).body.kind).toBe("escalation");
    const before = requests.length;
    const step = {
      agent: e.agent,
      toolName: "pwsh",
      callId: "c1",
      reason: "escalate sandbox to danger-full-access: j",
    };
    expect(await h["approval/request"](step)).toBe("allowed-once");
    expect(requests).toHaveLength(before);
    answer = () => [200, "rejected"];
    expect(await h["approval/request"](step)).toBe("rejected"); // the grant is used up
    expect(requests.at(-1).body.kind).toBe("escalation");
  });

  it("does not reuse an escalation grant for another tool name", async () => {
    const h = gated();
    const e = exec("pwsh", {
      command: "x",
      sandbox_permissions: "danger-full-access",
      justification: "j",
    });
    await h["tools/pre-execute"](e, allow);
    expect(await askOf(h, e)).toBe("allowed-once");
    const before = requests.length;
    answer = () => [200, "rejected"];
    const other = {
      agent: e.agent,
      toolName: "write",
      callId: "c1",
      reason: "escalate sandbox to danger-full-access: j",
    };
    expect(await h["approval/request"](other)).toBe("rejected");
    expect(requests).toHaveLength(before + 1);
  });

  it("keeps a downstream denial", async () => {
    const h = gated();
    const deny = { kind: "deny", reason: "no" };
    expect(
      await h["tools/pre-execute"](exec("pwsh", { command: "x" }), () =>
        Promise.resolve(deny),
      ),
    ).toBe(deny);
  });

  it("cuts long arguments to fit the host's body cap", async () => {
    const h = gated();
    const e = exec("write", {
      file_path: path.join(outside, "big.md"),
      content: "字".repeat(100_000),
    });
    await h["tools/pre-execute"](e, allow);
    await askOf(h, e);
    const body = requests.at(-1).body;
    expect(body.truncated).toBe(true);
    expect(Buffer.byteLength(JSON.stringify(body))).toBeLessThan(64 * 1024);
    expect(body.args.file_path).toBe(path.join(outside, "big.md"));
  });
});

describe("never asks about what the student cannot see", () => {
  const settle = () => new Promise((r) => setTimeout(r, 50));

  it("rejects our own ask when its record is gone", async () => {
    const h = gated();
    await settle();
    const before = requests.length;
    const e = exec("pwsh", { command: "dir" }, "never-recorded");
    expect(await askOf(h, e)).toBe("rejected");
    expect(requests).toHaveLength(before);
  });

  it("rejects arguments too large to show", async () => {
    const h = gated();
    await settle();
    const big = "字".repeat(9000);
    const e = exec("write", {
      file_path: path.join(outside, "a.md"),
      content: big,
      a: big,
      b: big,
    });
    await h["tools/pre-execute"](e, allow);
    const before = requests.length;
    expect(await askOf(h, e)).toBe("rejected");
    expect(requests).toHaveLength(before);
  });

  it("rejects a truncated command or executor input", async () => {
    const h = gated();
    await settle();
    for (const [name, args] of [
      ["pwsh", { command: "x".repeat(9000) }],
      ["workflow", { script: "x".repeat(9000) }],
      ["job_kill", { job_id: "x".repeat(9000) }],
      ["run_code", { code: "x".repeat(9000) }],
      ["terminal_write", { input: "x".repeat(9000) }],
      ["schedule_create", { prompt: "x".repeat(9000) }],
      ["spawn_teammate", { prompt: "x".repeat(9000) }],
      ["subagent", { prompt: "x".repeat(9000) }],
      ["subagent_fork", { prompt: "x".repeat(9000) }],
    ]) {
      const e = exec(name, args);
      await h["tools/pre-execute"](e, allow);
      const before = requests.length;
      expect(await askOf(h, e)).toBe("rejected");
      expect(requests).toHaveLength(before);
    }
  });
});

describe("working directory", () => {
  it("never falls back to the workspace when the service is missing or throws", async () => {
    for (const get of [
      () => undefined,
      () => {
        throw new Error("boom");
      },
    ]) {
      const h = gated(get);
      const e = exec("write", { file_path: "a.md" });
      expect((await h["tools/pre-execute"](e, allow)).kind).toBe("ask");
      await askOf(h, e);
      expect(requests.at(-1).body).toMatchObject({
        kind: "ask-no-session",
        protected: true,
      });
    }
  });
});

describe("web_fetch", () => {
  it("refuses a private host and passes a public literal on", async () => {
    const h = gated();
    expect(
      await h["tools/pre-execute"](
        exec("web_fetch", { url: "http://127.0.0.1:3000/mcp" }),
        allow,
      ),
    ).toMatchObject({ kind: "deny" });
    expect(
      await h["tools/pre-execute"](
        exec("web_fetch", { url: "http://8.8.8.8/" }),
        allow,
      ),
    ).toEqual({ kind: "allow" });
  });
});
