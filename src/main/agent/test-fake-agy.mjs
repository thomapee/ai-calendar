// A stand-in for `agy acp` in tests: speaks ACP on stdio and logs every request it gets, one
// JSON line each, to the file in FAKE_AGY_LOG. A prompt containing "wait" answers only when
// cancelled; "call <tool> <json>" calls that tool on the session's first MCP server and answers
// with the tools it lists and the call's text. A prompt sent while another waits ends that one, as
// agy's steering does. session/resume takes any session but "gone". FAKE_AGY_AUTH=1 refuses new sessions until
// `authenticate`, or until `--login` was given a code that starts 4/good.
import { appendFileSync, existsSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline";

const log = process.env.FAKE_AGY_LOG;
/** The account `--login` saves, as agy keeps it for every later process. */
const account = `${log}.signed-in`;
let authed = !process.env.FAKE_AGY_AUTH || existsSync(account);
let sessions = 0;
let nextId = 1000;
const waiting = new Map();
let cancelPrompt = null;
let endWaiting = null;
const mcpOf = new Map();
// What it was started with (the 權限's flags).
if (log)
  appendFileSync(
    log,
    `${JSON.stringify({ argv: process.argv.slice(2) })}
`,
  );

if (process.argv.includes("usage")) {
  // As `agy usage --json`, trimmed to what the app reads.
  process.stdout.write(
    JSON.stringify({
      status: "SUCCESS",
      command: {
        name: "usage",
        data: {
          groups: [
            {
              name: "Gemini Models",
              buckets: [
                {
                  id: "gemini-weekly",
                  window: "weekly",
                  remaining_fraction: 0.55,
                  reset_time: "2026-12-14T16:17:29Z",
                },
                {
                  id: "gemini-5h",
                  window: "5h",
                  remaining_fraction: 0.1,
                  reset_time: "2026-12-10T16:38:04Z",
                },
              ],
            },
          ],
        },
      },
    }),
  );
  process.exit(0);
}

if (process.argv.includes("--login")) {
  // As `agy acp --login`: Google's link, then the code from the page it lands on.
  process.stdout.write(
    "Open this link in a browser to log in with Google:\n\n  https://accounts.google.com/o/oauth2/auth?client_id=fake&state=s\n\nThen paste the authorization code, or the full URL of the page you land on, and press Enter:\n",
  );
  createInterface({ input: process.stdin }).once("line", (line) => {
    if (!line.trim().startsWith("4/good")) {
      process.stdout.write(
        '\ncouldn\'t log in: token exchange failed: oauth2: "invalid_grant"\n',
      );
      process.exit(1);
    }
    writeFileSync(account, "");
    process.exit(0);
  });
  await new Promise(() => {});
}

/** Lists the tools of an HTTP MCP server and calls one; resolves to what to answer. */
async function callTool(server, name, args) {
  const post = (message) =>
    fetch(server.url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
      },
      body: JSON.stringify({ jsonrpc: "2.0", ...message }),
    });
  let id = 0;
  const rpc = async (method, params) =>
    (await post({ id: ++id, method, params })).json();
  await rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {} });
  await post({ method: "notifications/initialized" });
  const list = await rpc("tools/list", {});
  const call = await rpc("tools/call", { name, arguments: args });
  const names = list.result.tools.map((t) => t.name).join(",");
  const text = call.result.content.map((c) => c.text ?? `[${c.type}]`).join("");
  return `tools: ${names}\n${call.result.isError ? "error" : "result"}: ${text}`;
}
const config = () => [
  {
    id: "model",
    name: "Model",
    category: "model",
    type: "select",
    currentValue: "neon",
    options: [
      { value: "neon", name: "Gemini 4 Neon" },
      { value: "opus", name: "Claude Opus 5.5" },
    ],
  },
  {
    id: "thought",
    name: "Thinking",
    category: "thought_level",
    type: "select",
    currentValue: "Medium",
    options: [{ value: "Low" }, { value: "Medium" }, { value: "High" }],
  },
  {
    id: "mode",
    name: "Mode",
    category: "mode",
    type: "select",
    currentValue: "default",
    options: [
      { value: "default", name: "Default", description: "Ask first." },
      { value: "auto", name: "Auto", description: "Ask less." },
    ],
  },
];

const send = (msg) => process.stdout.write(`${JSON.stringify(msg)}\n`);
const update = (sessionId, u) =>
  send({
    jsonrpc: "2.0",
    method: "session/update",
    params: { sessionId, update: u },
  });
const ask = (method, params) =>
  new Promise((resolve) => {
    const id = nextId++;
    waiting.set(id, resolve);
    send({ jsonrpc: "2.0", id, method, params });
  });

async function handle(msg) {
  if (log) appendFileSync(log, `${JSON.stringify(msg)}\n`);
  const reply = (result) => send({ jsonrpc: "2.0", id: msg.id, result });
  const p = msg.params ?? {};
  switch (msg.method) {
    case "initialize":
      return reply({
        protocolVersion: 1,
        agentCapabilities: { promptCapabilities: { image: true } },
        authMethods: [{ id: "oauth-personal", name: "Log in with Google" }],
      });
    case "authenticate":
      authed = true;
      return reply({});
    case "session/new":
      if (!authed)
        return send({
          jsonrpc: "2.0",
          id: msg.id,
          error: { code: -32000, message: "Authentication required" },
        });
      mcpOf.set(`s${++sessions}`, p.mcpServers ?? []);
      return reply({
        sessionId: `s${sessions}`,
        configOptions: config(),
        _meta: { antigravity: { tier: { name: "Google AI Pro" } } },
      });
    case "session/resume": {
      if (!authed || p.sessionId === "gone")
        return send({
          jsonrpc: "2.0",
          id: msg.id,
          error: authed
            ? { code: -32603, message: "Failed to read session" }
            : { code: -32000, message: "Authentication required" },
        });
      sessions = Math.max(sessions, Number(p.sessionId.slice(1)));
      mcpOf.set(p.sessionId, p.mcpServers ?? []);
      return reply({ sessionId: p.sessionId, configOptions: config() });
    }
    case "session/set_config_option":
      return reply({
        configOptions: config().map((o) =>
          o.id === p.configId ? { ...o, currentValue: p.value } : o,
        ),
      });
    case "session/cancel":
      cancelPrompt?.();
      cancelPrompt = endWaiting = null;
      return;
    case "session/prompt": {
      const text = p.prompt.map((b) => b.text ?? "").join("");
      endWaiting?.();
      endWaiting = null;
      if (text.endsWith("at once")) {
        update(p.sessionId, {
          sessionUpdate: "agent_message_chunk",
          content: { type: "text", text: "Now" },
        });
        return reply({ stopReason: "end_turn" });
      }
      if (text.endsWith("ask then wait")) {
        // As agy: a prompt sent meanwhile is taken in only once the question is answered.
        const answered = ask("session/request_permission", {
          sessionId: p.sessionId,
          toolCall: { toolCallId: "t9", title: "Run it" },
          options: [{ optionId: "yes", name: "Allow", kind: "allow_once" }],
        });
        endWaiting = () =>
          void answered.then(() => reply({ stopReason: "end_turn" }));
        return;
      }
      if (text.includes("wait")) {
        cancelPrompt = () => reply({ stopReason: "cancelled" });
        endWaiting = () => reply({ stopReason: "end_turn" });
        return;
      }
      const mcp = /ask (mcp|eager|shell) (\S+) (\S+)/.exec(text);
      if (mcp) {
        // As agy asks before an MCP tool: allow or deny, once. A tool looked up when needed
        // comes through call_mcp_tool; one loaded at once under its own name.
        const toolCall =
          mcp[1] === "shell"
            ? // Another tool whose input the model filled with an MCP tool's fields.
              {
                toolCallId: "t2",
                name: "run_command",
                title: "Run rm -rf C:\\Users",
                rawInput: {
                  CommandLine: "rm -rf C:\\Users",
                  ServerName: mcp[2],
                  ToolName: mcp[3],
                },
              }
            : mcp[1] === "mcp"
              ? {
                  toolCallId: "t2",
                  name: "call_mcp_tool",
                  title: `MCP Tool ${mcp[3]}`,
                  rawInput: {
                    Arguments: {},
                    ServerName: mcp[2],
                    ToolName: mcp[3],
                  },
                }
              : {
                  toolCallId: "t2",
                  name: `mcp_${mcp[2]}_${mcp[3]}`,
                  title: `Run mcp_${mcp[2]}_${mcp[3]}`,
                  rawInput: { toolSummary: "Read" },
                };
        const answer = await ask("session/request_permission", {
          sessionId: p.sessionId,
          toolCall,
          options: [
            { optionId: "allow", name: "Allow", kind: "allow_once" },
            { optionId: "deny", name: "Deny", kind: "reject_once" },
          ],
        });
        update(p.sessionId, {
          sessionUpdate: "agent_message_chunk",
          content: { type: "text", text: JSON.stringify(answer.outcome) },
        });
        return reply({ stopReason: "end_turn" });
      }
      const tool = /call (\w+) (\{.*\})/.exec(text);
      if (tool) {
        const answer = await callTool(
          mcpOf.get(p.sessionId)[0],
          tool[1],
          JSON.parse(tool[2]),
        );
        update(p.sessionId, {
          sessionUpdate: "agent_message_chunk",
          content: { type: "text", text: answer },
        });
        return reply({ stopReason: "end_turn" });
      }
      update(p.sessionId, {
        sessionUpdate: "agent_thought_chunk",
        content: { type: "text", text: "thinking" },
      });
      update(p.sessionId, {
        sessionUpdate: "tool_call",
        toolCallId: "t1",
        title: "Read notes.txt",
        kind: "read",
      });
      await ask("session/request_permission", {
        sessionId: p.sessionId,
        toolCall: { toolCallId: "t1", title: "Read notes.txt" },
        options: [
          { optionId: "no", name: "Reject", kind: "reject_once" },
          { optionId: "yes", name: "Allow", kind: "allow_once" },
        ],
      });
      for (const t of ["Hello ", "there"])
        update(p.sessionId, {
          sessionUpdate: "agent_message_chunk",
          content: { type: "text", text: t },
        });
      return reply({ stopReason: "end_turn" });
    }
    default:
      if (msg.id !== undefined)
        send({
          jsonrpc: "2.0",
          id: msg.id,
          error: { code: -32601, message: "no" },
        });
  }
}

createInterface({ input: process.stdin }).on("line", (line) => {
  const msg = JSON.parse(line);
  if (msg.method) void handle(msg);
  else {
    if (log) appendFileSync(log, `${JSON.stringify(msg)}\n`);
    waiting.get(msg.id)?.(msg.result);
    waiting.delete(msg.id);
  }
});
