import { timingSafeEqual } from "node:crypto";
import { appTimeZone } from "@/lib/time";
import { getDb } from "@/server/db/client";
import { handleMcp, PARSE_ERROR, rpcError } from "@/server/mcp/protocol";
import { tools } from "@/server/mcp/tools";

const MAX_BODY_BYTES = 256 * 1024;

/** Length-safe constant-time comparison. */
function bearerMatches(header: string | null, expected: string): boolean {
  const given = Buffer.from(header?.match(/^Bearer (.+)$/)?.[1] ?? "");
  const want = Buffer.from(expected);
  return given.length === want.length && timingSafeEqual(given, want);
}

// Stateless JSON-RPC over HTTP POST (no SSE stream, no session). The agent
// reaches it with a per-launch bearer token; without PLANNER_MCP_TOKEN the
// endpoint does not exist.
async function handle(request: Request): Promise<Response> {
  const token = process.env.PLANNER_MCP_TOKEN;
  if (!token) return new Response(null, { status: 404 });
  if (request.method === "GET")
    return new Response(null, { status: 405, headers: { Allow: "POST" } });
  if (!bearerMatches(request.headers.get("authorization"), token))
    return new Response(null, {
      status: 401,
      headers: { "WWW-Authenticate": "Bearer" },
    });
  if (request.method === "DELETE") return new Response(null, { status: 200 });

  const declared = Number(request.headers.get("content-length") ?? 0);
  if (declared > MAX_BODY_BYTES) return new Response(null, { status: 413 });
  const text = await request.text();
  if (Buffer.byteLength(text) > MAX_BODY_BYTES)
    return new Response(null, { status: 413 });

  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return Response.json(rpcError(null, PARSE_ERROR, "Parse error"));
  }
  const response = handleMcp(body, {
    db: getDb(),
    tz: appTimeZone(),
    now: Date.now(),
    tools,
  });
  return response === null
    ? new Response(null, { status: 202 })
    : Response.json(response);
}

export const GET = handle;
export const POST = handle;
export const DELETE = handle;
