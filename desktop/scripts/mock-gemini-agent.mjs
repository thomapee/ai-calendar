// A scripted stand-in for the Gemini API (native generateContent and SSE streaming), for the ACP
// contract and the agent tests. The newest user text is the script, one instruction per line:
//   TOOL <name> <json-args>   the model calls this tool (the first one without a result yet)
//   REPLY <text>              the model's final text (default 好的，完成了。)
// Unlike e2e/mock-gemini.ts (the OpenAI-compatible endpoint the direct calls use), this speaks
// the native API that Gemini CLI uses.
import http from "node:http";

const DEFAULT_REPLY = "好的，完成了。";
const USAGE = {
  promptTokenCount: 120,
  cachedContentTokenCount: 0,
  candidatesTokenCount: 8,
  thoughtsTokenCount: 0,
  totalTokenCount: 128,
};
const ROUTE =
  /^\/v1beta\/models\/([^/:]+):(streamGenerateContent|generateContent)$/;

const isText = (p) => typeof p?.text === "string";
const isResult = (p) => p?.functionResponse !== undefined;

/** The script lines of the newest user turn and how many tool results followed it. */
export function readScript(body, fallback = "") {
  const contents = Array.isArray(body?.contents) ? body.contents : [];
  let at = -1;
  for (let i = contents.length - 1; i >= 0; i--) {
    const parts = contents[i]?.parts ?? [];
    if (
      contents[i]?.role === "user" &&
      parts.some(isText) &&
      !parts.some(isResult)
    ) {
      at = i;
      break;
    }
  }
  const text =
    at < 0
      ? ""
      : contents[at].parts
          .filter(isText)
          .map((p) => p.text)
          .join("\n");
  const scriptLines = (t) =>
    t
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l.startsWith("TOOL ") || l.startsWith("REPLY "));
  let lines = scriptLines(text);
  if (lines.length === 0) lines = scriptLines(fallback);
  let results = 0;
  for (const c of contents.slice(at + 1))
    results += (c?.parts ?? []).filter(isResult).length;
  return { lines, results };
}

/** The model's next parts for a request body. */
export function nextParts(body, fallback = "") {
  if (body?.generationConfig?.responseMimeType === "application/json") {
    // Gemini CLI's own checks (next speaker and the like).
    return [{ text: '{"reasoning":"mock","next_speaker":"user"}' }];
  }
  const { lines, results } = readScript(body, fallback);
  const tools = lines.filter((l) => l.startsWith("TOOL "));
  if (results < tools.length) {
    const m = /^TOOL\s+(\S+)\s*(.*)$/.exec(tools[results]);
    let args = {};
    try {
      args = m[2] ? JSON.parse(m[2]) : {};
    } catch {
      args = {};
    }
    return [{ functionCall: { name: m[1], args } }];
  }
  const reply = lines.find((l) => l.startsWith("REPLY "));
  return [{ text: reply ? reply.slice("REPLY ".length) : DEFAULT_REPLY }];
}

/**
 * Starts the mock on 127.0.0.1 (a free port unless given). `script` is used when the newest
 * user text holds no script lines (the eval requests).
 */
export function startMockGeminiAgent({ port = 0, script = "" } = {}) {
  const requests = [];
  let failure = null;
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const url = new URL(req.url, "http://mock");
      let body = null;
      try {
        body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      } catch {
        body = null;
      }
      const apiKey = req.headers["x-goog-api-key"];
      requests.push({
        path: url.pathname,
        query: url.search,
        apiKey: typeof apiKey === "string" ? apiKey : undefined,
        body,
      });
      if (failure) {
        const f = failure;
        failure = null;
        res.writeHead(f.status, { "content-type": "application/json" });
        res.end(JSON.stringify(f.body));
        return;
      }
      const route = ROUTE.exec(url.pathname);
      if (req.method !== "POST" || !route) {
        res.writeHead(404, { "content-type": "application/json" });
        res.end('{"error":{"code":404,"message":"not found"}}');
        return;
      }
      const parts = nextParts(body, script);
      const candidate = (p) => ({
        candidates: [
          {
            content: { role: "model", parts: p },
            finishReason: "STOP",
            index: 0,
          },
        ],
        usageMetadata: USAGE,
        modelVersion: route[1],
      });
      if (route[2] === "generateContent") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify(candidate(parts)));
        return;
      }
      res.writeHead(200, { "content-type": "text/event-stream" });
      const text = parts[0]?.text;
      if (typeof text === "string" && text.length > 1) {
        // Two chunks, so streaming is exercised; usage rides on the last one.
        const half = Math.ceil(text.length / 2);
        const first = candidate([{ text: text.slice(0, half) }]);
        delete first.usageMetadata;
        delete first.candidates[0].finishReason;
        res.write(`data: ${JSON.stringify(first)}\r\n\r\n`);
        res.write(
          `data: ${JSON.stringify(candidate([{ text: text.slice(half) }]))}\r\n\r\n`,
        );
      } else {
        res.write(`data: ${JSON.stringify(candidate(parts))}\r\n\r\n`);
      }
      res.end();
    });
  });
  return new Promise((resolve) => {
    server.listen(port, "127.0.0.1", () => {
      const { port: bound } = server.address();
      resolve({
        url: `http://127.0.0.1:${bound}`,
        requests,
        failNext(status, body) {
          failure = { status, body };
        },
        stop: () =>
          new Promise((r) => {
            server.closeAllConnections?.();
            server.close(() => r());
          }),
      });
    });
  });
}
