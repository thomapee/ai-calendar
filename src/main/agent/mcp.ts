import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
import { randomBytes } from "node:crypto";
import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";

/**
 * The app's own tools as an MCP server, for an agent that runs its own loop (agy): Streamable
 * HTTP on a local URL with a random path, one JSON reply per request and no event stream.
 */
export type ToolServer = {
  url: string;
  /** Stops every call still running (停止). */
  abortAll: () => void;
  close: () => void;
};

type Rpc = { id?: unknown; method?: unknown; params?: unknown };

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

function body(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

export async function startToolServer(
  tools: () => readonly ToolDefinition[],
  version = "0.0.0",
): Promise<ToolServer> {
  // ESM-only, and the main bundle is CommonJS (see loadPi).
  const { validateToolArguments } = await import("@earendil-works/pi-ai");
  const secret = randomBytes(16).toString("hex");
  const running = new Map<unknown, AbortController>();

  async function call(params: unknown): Promise<unknown> {
    const name = isObj(params) ? params.name : undefined;
    const args =
      isObj(params) && isObj(params.arguments) ? params.arguments : {};
    const tool = tools().find((t) => t.name === name);
    if (!tool)
      return {
        content: [{ type: "text", text: `沒有這個工具：${String(name)}` }],
        isError: true,
      };
    const abort = new AbortController();
    const key = Symbol(tool.name);
    running.set(key, abort);
    try {
      // As Pi checks its own model's calls (agy's come with no such check): a wrong argument is
      // told to agy as such, not met as a JavaScript error deep in the tool.
      const checked: unknown = validateToolArguments(tool, {
        type: "toolCall",
        id: "mcp",
        name: tool.name,
        arguments: (tool.prepareArguments?.(args) ?? args) as never,
      });
      const result = await tool.execute(
        "mcp",
        checked,
        abort.signal,
        undefined,
        {} as never,
      );
      return {
        content: result.content.map((c) =>
          c.type === "text"
            ? { type: "text", text: c.text }
            : { type: "image", data: c.data, mimeType: c.mimeType },
        ),
      };
    } catch (err) {
      return {
        content: [
          {
            type: "text",
            text: err instanceof Error ? err.message : String(err),
          },
        ],
        isError: true,
      };
    } finally {
      running.delete(key);
    }
  }

  async function answer(rpc: Rpc): Promise<unknown> {
    switch (rpc.method) {
      case "initialize":
        return {
          protocolVersion:
            isObj(rpc.params) && typeof rpc.params.protocolVersion === "string"
              ? rpc.params.protocolVersion
              : "2025-06-18",
          capabilities: { tools: {} },
          serverInfo: { name: "ai-calendar", version },
        };
      case "ping":
        return {};
      case "tools/list":
        return {
          tools: tools().map((t) => ({
            name: t.name,
            description: t.description,
            inputSchema: t.parameters,
            // agy shows its model an editor's MCP tools only when it looks them up, unless they
            // are marked to load at once: these are few, and the app's own.
            _meta: { "antigravity/alwaysLoad": true },
          })),
        };
      case "tools/call":
        return call(rpc.params);
      default:
        throw Object.assign(new Error(`Unknown method ${String(rpc.method)}`), {
          code: -32601,
        });
    }
  }

  const server = createServer((req, res) => {
    void (async () => {
      if (req.url !== `/${secret}`) {
        res.writeHead(404).end();
        return;
      }
      // GET would open an event stream for messages from the server, and it sends none.
      if (req.method !== "POST") {
        res.writeHead(405, { allow: "POST" }).end();
        return;
      }
      let rpc: Rpc;
      try {
        rpc = JSON.parse(await body(req)) as Rpc;
      } catch {
        res.writeHead(400).end();
        return;
      }
      // A notification (no id) gets no reply.
      if (rpc.id === undefined) {
        res.writeHead(202).end();
        return;
      }
      let reply: unknown;
      try {
        reply = { jsonrpc: "2.0", id: rpc.id, result: await answer(rpc) };
      } catch (err) {
        reply = {
          jsonrpc: "2.0",
          id: rpc.id,
          error: {
            code: (err as { code?: number }).code ?? -32603,
            message: err instanceof Error ? err.message : String(err),
          },
        };
      }
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify(reply));
    })();
  });
  await new Promise<void>((resolve) =>
    server.listen(0, "127.0.0.1", () => resolve()),
  );
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}/${secret}`,
    abortAll: () => {
      for (const abort of running.values()) abort.abort();
    },
    close: () => {
      for (const abort of running.values()) abort.abort();
      server.close();
    },
  };
}
