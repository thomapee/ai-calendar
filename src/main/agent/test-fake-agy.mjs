// A stand-in for `agy acp` in tests: speaks ACP on stdio and logs every request it gets, one
// JSON line each, to the file in FAKE_AGY_LOG. A prompt containing "wait" answers only when
// cancelled; "call <tool> <json>" calls that tool on the session's first MCP server and answers
// with the tools it lists and the call's text. FAKE_AGY_AUTH=1 refuses new sessions until
// `authenticate`.
import { spawn } from "node:child_process";
import { appendFileSync } from "node:fs";
import { createInterface } from "node:readline";

const log = process.env.FAKE_AGY_LOG;
let authed = process.env.FAKE_AGY_AUTH !== "1";
let sessions = 0;
let nextId = 1000;
const waiting = new Map();
let cancelPrompt = null;
const mcpOf = new Map();

/** Lists the tools of a stdio MCP server and calls one; resolves to what to answer. */
async function callTool(server, name, args) {
  const child = spawn(server.command, server.args, {
    env: {
      ...process.env,
      ...Object.fromEntries(server.env.map((e) => [e.name, e.value])),
    },
    stdio: ["pipe", "pipe", "inherit"],
  });
  const replies = new Map();
  createInterface({ input: child.stdout }).on("line", (line) => {
    const msg = JSON.parse(line);
    replies.get(msg.id)?.(msg);
  });
  let id = 0;
  const rpc = (method, params) =>
    new Promise((resolve) => {
      replies.set(++id, resolve);
      child.stdin.write(
        `${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`,
      );
    });
  await rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {} });
  child.stdin.write(
    `${JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" })}\n`,
  );
  const list = await rpc("tools/list", {});
  const call = await rpc("tools/call", { name, arguments: args });
  child.kill();
  const names = list.result.tools.map((t) => t.name).join(",");
  const text = call.result.content.map((c) => c.text ?? `[${c.type}]`).join("");
  return `tools: ${names}\n${call.result.isError ? "error" : "result"}: ${text}`;
}
const config = () => [
  {
    id: "thought",
    name: "Thinking",
    category: "thought_level",
    type: "select",
    currentValue: "Medium",
    options: [{ value: "Low" }, { value: "Medium" }, { value: "High" }],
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
      return reply({ sessionId: `s${sessions}`, configOptions: config() });
    case "session/set_config_option":
      return reply({
        configOptions: config().map((o) => ({ ...o, currentValue: p.value })),
      });
    case "session/cancel":
      cancelPrompt?.();
      return;
    case "session/prompt": {
      const text = p.prompt.map((b) => b.text ?? "").join("");
      if (text.includes("wait")) {
        cancelPrompt = () => reply({ stopReason: "cancelled" });
        return;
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
        toolCall: { toolCallId: "t1" },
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
