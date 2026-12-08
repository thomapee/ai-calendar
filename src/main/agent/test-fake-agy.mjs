// A stand-in for `agy acp` in tests: speaks ACP on stdio and logs every request it gets, one
// JSON line each, to the file in FAKE_AGY_LOG. A prompt containing "wait" answers only when
// cancelled; FAKE_AGY_AUTH=1 refuses new sessions until `authenticate`.
import { appendFileSync } from "node:fs";
import { createInterface } from "node:readline";

const log = process.env.FAKE_AGY_LOG;
let authed = process.env.FAKE_AGY_AUTH !== "1";
let sessions = 0;
let nextId = 1000;
const waiting = new Map();
let cancelPrompt = null;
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
      return reply({ sessionId: `s${++sessions}`, configOptions: config() });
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
