import { z } from "zod";
import type { Db } from "../db/client";
import { ChangeError } from "../previews/previews";

/** An expected tool failure whose message the agent sees (zh-Hant). */
export class ToolError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ToolError";
  }
}

export type ToolContext = { tz: string; now: number };

export type Tool<I> = {
  name: string;
  description: string;
  input: z.ZodType<I>;
  run(db: Db, input: I, ctx: ToolContext): unknown;
};

export type McpDeps = {
  db: Db;
  tz: string;
  now: number;
  tools: Tool<unknown>[];
};

const SERVER_VERSION = "0.1.0";
const DEFAULT_PROTOCOL = "2025-06-18";
const INSTRUCTIONS =
  "Reads and proposes changes to the student's weekly planner. Changes are only ever proposed; the student confirms them.";

export const PARSE_ERROR = -32700;
export const INVALID_REQUEST = -32600;
export const METHOD_NOT_FOUND = -32601;

export function rpcError(
  id: unknown,
  code: number,
  message: string,
): { jsonrpc: "2.0"; id: unknown; error: { code: number; message: string } } {
  return { jsonrpc: "2.0", id: id ?? null, error: { code, message } };
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

const failure = (text: string) => ({
  isError: true,
  content: [{ type: "text", text }],
});

function callTool(params: unknown, deps: McpDeps): object {
  const p = isObject(params) ? params : {};
  const tool = deps.tools.find((t) => t.name === p.name);
  if (!tool) return failure("找不到這個工具");
  const parsed = tool.input.safeParse(p.arguments ?? {});
  if (!parsed.success)
    return failure(
      parsed.error.issues
        .map((i) =>
          // The path tells the agent which field to fix, as the G0 stub did.
          i.path.length ? `${i.path.join(".")}：${i.message}` : i.message,
        )
        .join("；"),
    );
  try {
    const result = tool.run(deps.db, parsed.data, {
      tz: deps.tz,
      now: deps.now,
    });
    return {
      content: [{ type: "text", text: JSON.stringify(result) }],
    };
  } catch (error) {
    if (error instanceof ToolError || error instanceof ChangeError)
      return failure(error.message);
    // Never log the arguments: they carry the student's data.
    console.error(
      `[mcp] tool ${tool.name} failed: ${error instanceof Error ? error.name : "unknown"}`,
    );
    return failure("工具執行失敗");
  }
}

/** The request id if it may be echoed (string, number, null), else null. */
function validId(body: unknown): string | number | null {
  const id = isObject(body) ? body.id : null;
  return typeof id === "string" || typeof id === "number" ? id : null;
}

/** One JSON-RPC message in, the response out; null for a notification (HTTP 202). */
export function handleMcp(body: unknown, deps: McpDeps): object | null {
  if (!isObject(body) || typeof body.method !== "string")
    return rpcError(validId(body), INVALID_REQUEST, "Invalid Request");
  if (body.id !== undefined && validId(body) !== body.id)
    return rpcError(null, INVALID_REQUEST, "Invalid Request");
  if (body.id === undefined) return null;
  const params = isObject(body.params) ? body.params : {};
  const ok = (result: object) => ({ jsonrpc: "2.0", id: body.id, result });
  switch (body.method) {
    case "initialize":
      return ok({
        protocolVersion:
          typeof params.protocolVersion === "string"
            ? params.protocolVersion
            : DEFAULT_PROTOCOL,
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: "planner", version: SERVER_VERSION },
        instructions: INSTRUCTIONS,
      });
    case "ping":
      return ok({});
    case "tools/list":
      return ok({
        tools: deps.tools.map((t) => ({
          name: t.name,
          description: t.description,
          inputSchema: z.toJSONSchema(t.input),
        })),
      });
    case "tools/call":
      return ok(callTool(body.params, deps));
    default:
      return rpcError(body.id, METHOD_NOT_FOUND, "Method not found");
  }
}
