import { createServer, type Server } from "node:http";

export const MOCK_PORT = 3199;

const SPLIT_PROMPT_START = "你是台灣大學生的學習助理。把使用者的作業拆成";

type Message = { role: string; content: unknown };

const USAGE = {
  prompt_tokens: 10,
  completion_tokens: 10,
  prompt_tokens_details: { cached_tokens: 0 },
};

function lastUserText(messages: Message[]): string {
  const last = [...messages].reverse().find((m) => m.role === "user");
  return typeof last?.content === "string"
    ? last.content
    : JSON.stringify(last?.content ?? "");
}

function contentFor(messages: Message[]): unknown {
  const system = messages.find((m) => m.role === "system");
  if (
    typeof system?.content === "string" &&
    system.content.startsWith(SPLIT_PROMPT_START)
  ) {
    return {
      steps: [
        { title: "整理重點", minutes: 30 },
        { title: "撰寫初稿", minutes: 60 },
        { title: "修改並繳交", minutes: 30 },
      ],
    };
  }
  const user = lastUserText(messages);
  if (user.includes("image_url")) {
    return {
      items: [{ kind: "exam", title: "E2E 小考", due: { dayOffset: 1 } }],
    };
  }
  if (user.includes("E2E-EMPTY")) return { items: [] };
  if (user.includes("E2E-ITEM")) {
    return { items: [{ kind: "assignment", title: "E2E 心得" }] };
  }
  if (user.includes("E2E-AGENT")) {
    return { items: [{ kind: "assignment", title: "E2E 代理報告" }] };
  }
  return { items: [] };
}

/** A fake Gemini OpenAI-compatible endpoint so E2E never reaches the real API. Logs counts only, no headers or bodies. */
export function startMockGemini(port = MOCK_PORT): Promise<Server> {
  let requests = 0;
  const server = createServer((req, res) => {
    if (req.method !== "POST" || req.url !== "/chat/completions") {
      res.writeHead(404).end();
      return;
    }
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      try {
        const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as {
          messages: Message[];
        };
        requests += 1;
        console.log(`[mock-gemini] request #${requests}`);
        const content = JSON.stringify(contentFor(body.messages));
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            choices: [{ message: { content } }],
            usage: USAGE,
          }),
        );
      } catch {
        res.writeHead(400).end();
      }
    });
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => resolve(server));
  });
}
