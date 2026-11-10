// A scripted Anthropic-Messages SSE server that stands in for the model in the dsh contract
// (desktop/scripts/dsh-contract.mjs). No API key, no cost.
//
// The user prompt carries the script:
//   TOOL <name> <json-args>   each model step emits the next unanswered TOOL line as a tool_use
//   REPLY <text>              the final text reply (default: a short Traditional sentence)
// Requests without tools (title generation) get a short text. Every request is recorded with
// its path, auth headers and tool names, so the contract can check what reached the "model".
//
// usage as a module: const llm = await startMockLlm(); llm.url; llm.requests; await llm.stop()
// usage as a CLI:    node desktop/scripts/mock-llm.mjs [port]
import http from "node:http";
import path from "node:path";
import { pathToFileURL } from "node:url";

const textOf = (content) =>
  typeof content === "string"
    ? content
    : (content ?? [])
        .filter((b) => b.type === "text")
        .map((b) => b.text)
        .join("\n");

/** What the model does next for this request body. */
export function plan(body) {
  const msgs = Array.isArray(body.messages) ? body.messages : [];
  const userText = msgs
    .filter((m) => m.role === "user")
    .map((m) => textOf(m.content))
    .join("\n");
  const reply = /^REPLY (.*)$/m.exec(userText)?.[1];
  if (!Array.isArray(body.tools) || body.tools.length === 0)
    return { text: "測試標題" };
  let idx = -1;
  for (let i = msgs.length - 1; i >= 0; i--) {
    if (msgs[i].role === "user" && /^TOOL /m.test(textOf(msgs[i].content))) {
      idx = i;
      break;
    }
  }
  if (idx < 0) return { text: reply ?? "測試回覆" };
  const steps = textOf(msgs[idx].content)
    .split("\n")
    .filter((l) => l.startsWith("TOOL "))
    .map((l) => {
      const m = /^TOOL (\S+) (.*)$/.exec(l);
      if (!m) throw new Error(`bad TOOL line: ${l}`);
      return { name: m[1], input: JSON.parse(m[2]) };
    });
  const used = msgs
    .slice(idx + 1)
    .filter((m) => m.role === "assistant")
    .flatMap((m) => (Array.isArray(m.content) ? m.content : []))
    .filter((b) => b.type === "tool_use").length;
  if (used < steps.length)
    return { tool: steps[used], id: `toolu_mock_${Date.now()}_${used}` };
  return { text: reply ?? `完成（${steps.length} 個步驟）` };
}

function sse(res, events) {
  res.writeHead(200, {
    "content-type": "text/event-stream",
    "cache-control": "no-cache",
  });
  for (const [event, data] of events)
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  res.end();
}

function streamMessage(res, n, model, p) {
  const start = [
    "message_start",
    {
      type: "message_start",
      message: {
        id: `msg_${n}`,
        type: "message",
        role: "assistant",
        model,
        content: [],
        stop_reason: null,
        stop_sequence: null,
        usage: { input_tokens: 10, output_tokens: 1 },
      },
    },
  ];
  const end = (reason) => [
    [
      "message_delta",
      {
        type: "message_delta",
        delta: { stop_reason: reason, stop_sequence: null },
        usage: { output_tokens: 5 },
      },
    ],
    ["message_stop", { type: "message_stop" }],
  ];
  if (p.tool) {
    sse(res, [
      start,
      [
        "content_block_start",
        {
          type: "content_block_start",
          index: 0,
          content_block: {
            type: "tool_use",
            id: p.id,
            name: p.tool.name,
            input: {},
          },
        },
      ],
      [
        "content_block_delta",
        {
          type: "content_block_delta",
          index: 0,
          delta: {
            type: "input_json_delta",
            partial_json: JSON.stringify(p.tool.input),
          },
        },
      ],
      ["content_block_stop", { type: "content_block_stop", index: 0 }],
      ...end("tool_use"),
    ]);
    return;
  }
  // Split into small deltas, like a real stream, so the gate's buffering is exercised.
  const pieces = [...p.text.matchAll(/[\s\S]{1,3}/g)].map(([piece]) => [
    "content_block_delta",
    {
      type: "content_block_delta",
      index: 0,
      delta: { type: "text_delta", text: piece },
    },
  ]);
  sse(res, [
    start,
    [
      "content_block_start",
      {
        type: "content_block_start",
        index: 0,
        content_block: { type: "text", text: "" },
      },
    ],
    ...pieces,
    ["content_block_stop", { type: "content_block_stop", index: 0 }],
    ...end("end_turn"),
  ]);
}

export async function startMockLlm({ port = 0, log = () => {} } = {}) {
  /** @type {Array<{ n: number, path: string, authorization?: string, apiKey?: string, toolNames: string[], decision: string, body: unknown }>} */
  const requests = [];
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8");
      let body = {};
      try {
        body = JSON.parse(raw);
      } catch {
        // not JSON: recorded as an empty body
      }
      const n = requests.length + 1;
      const entry = {
        n,
        path: req.url ?? "",
        authorization: req.headers.authorization,
        apiKey: req.headers["x-api-key"],
        toolNames: Array.isArray(body.tools)
          ? body.tools.map((t) => t.name)
          : [],
        decision: "",
        body,
      };
      requests.push(entry);
      if (entry.path.includes("count_tokens")) {
        entry.decision = "count_tokens";
        res
          .writeHead(200, { "content-type": "application/json" })
          .end(JSON.stringify({ input_tokens: 10 }));
        return;
      }
      if (!entry.path.includes("/messages")) {
        entry.decision = "other";
        res
          .writeHead(200, { "content-type": "application/json" })
          .end(JSON.stringify({ content: "mock" }));
        return;
      }
      let p;
      try {
        p = plan(body);
      } catch (error) {
        entry.decision = `error ${error.message}`;
        res.writeHead(400).end();
        return;
      }
      entry.decision = p.tool ? `tool ${p.tool.name}` : "text";
      log(`mock-llm #${n} ${entry.path} ${entry.decision}`);
      streamMessage(res, n, body.model ?? "deepseek-flash", p);
    });
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", resolve);
  });
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    requests,
    stop: () =>
      new Promise((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href
) {
  const llm = await startMockLlm({
    port: Number(process.argv[2] ?? 0),
    log: console.log,
  });
  console.log(`mock llm on ${llm.url}`);
}
