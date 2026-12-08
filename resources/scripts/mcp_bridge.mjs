// The app's tools as a stdio MCP server: each JSON-RPC line is posted to the app's tool server
// (AI_CALENDAR_MCP_URL) and its reply written back as one line. Run by Electron as Node.
import { createInterface } from "node:readline";

const url = process.env.AI_CALENDAR_MCP_URL;
if (!url) {
  console.error("AI_CALENDAR_MCP_URL is not set");
  process.exit(1);
}

for await (const line of createInterface({ input: process.stdin })) {
  if (!line.trim()) continue;
  // Requests run side by side; replies carry their id.
  void fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: line,
  })
    .then((res) => res.text())
    .then((text) => {
      if (text) process.stdout.write(text.replace(/\r?\n/g, " ") + "\n");
    })
    .catch((err) => {
      let id;
      try {
        id = JSON.parse(line).id;
      } catch {
        return;
      }
      if (id === undefined) return;
      process.stdout.write(
        JSON.stringify({
          jsonrpc: "2.0",
          id,
          error: { code: -32603, message: String(err?.message ?? err) },
        }) + "\n",
      );
    });
}
